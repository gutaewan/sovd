import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { registerCapabilityRoutes } from "./api/capabilities.ts";
import { loadCoverage, type CoverageDocument } from "./api/coverage.ts";
import { registerDataRoutes } from "./api/data.ts";
import { registerEntityRoutes } from "./api/entities.ts";
import { installErrorHandler } from "./api/errors.ts";
import { registerFaultRoutes } from "./api/faults.ts";
import { registerOperationRoutes } from "./api/operations.ts";
import { SimulatorBackend } from "./backends/simulator/index.ts";
import { loadScenario } from "./backends/simulator/scenario-loader.ts";
import type { DiagnosticBackend } from "./core/backend.ts";
import { OperationService } from "./core/operation-service.ts";
import type { Clock, IdGenerator } from "./core/runtime.ts";
import { createAuthHook } from "./platform/auth.ts";
import { systemClock } from "./platform/clock.ts";
import { loadConfig, type AppConfig } from "./platform/config.ts";
import { uuidGenerator } from "./platform/ids.ts";
import { createLoggerOptions } from "./platform/logging.ts";

export interface BuildServerOptions {
  config?: AppConfig;
  backend?: DiagnosticBackend;
  coverage?: CoverageDocument;
  clock?: Clock;
  ids?: IdGenerator;
  logger?: boolean;
  backendName?: string;
}

export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const clock = options.clock ?? systemClock;
  const ids = options.ids ?? uuidGenerator;
  const coverage = options.coverage ?? (await loadCoverage(config.coveragePath));
  const backend =
    options.backend ??
    new SimulatorBackend(await loadScenario(config.scenarioPath), clock, ids);

  const app = Fastify({
    logger: options.logger === false ? false : createLoggerOptions(config.logLevel),
    genReqId: () => randomUUID(),
  });
  installErrorHandler(app);

  app.get("/healthz", async () => ({ status: "ok" }));
  const backendName = options.backendName ?? (options.backend ? "custom" : "simulator");
  app.get("/readyz", async () => ({ status: "ready", backend: backendName }));

  await app.register(async (protectedApi) => {
    protectedApi.addHook("preHandler", createAuthHook(config.authMode, config.devToken));
    const operations = new OperationService(backend);
    registerCapabilityRoutes(protectedApi, coverage);
    registerEntityRoutes(protectedApi, backend);
    registerFaultRoutes(protectedApi, backend);
    registerDataRoutes(protectedApi, backend);
    registerOperationRoutes(protectedApi, operations);
  });

  return app;
}

