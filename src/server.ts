import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { registerCapabilityRoutes } from "./api/capabilities.ts";
import { loadCoverage, type CoverageDocument } from "./api/coverage.ts";
import { registerDataRoutes } from "./api/data.ts";
import { registerEntityRoutes } from "./api/entities.ts";
import { installErrorHandler } from "./api/errors.ts";
import { registerFaultRoutes } from "./api/faults.ts";
import { registerOperationRoutes } from "./api/operations.ts";
import { DiagnosticDocumentWorkspace } from "./backends/odx-otx/document-workspace.ts";
import { createOdxOtxImportBackend } from "./backends/odx-otx/index.ts";
import { SimulatorBackend } from "./backends/simulator/index.ts";
import type { SimulatorControl } from "./backends/simulator/control.ts";
import { loadScenario } from "./backends/simulator/scenario-loader.ts";
import type { DiagnosticBackend } from "./core/backend.ts";
import { OperationService } from "./core/operation-service.ts";
import type { Clock, IdGenerator } from "./core/runtime.ts";
import { createAuthHook } from "./platform/auth.ts";
import { systemClock } from "./platform/clock.ts";
import { loadConfig, type AppConfig } from "./platform/config.ts";
import { uuidGenerator } from "./platform/ids.ts";
import { createLoggerOptions } from "./platform/logging.ts";
import {
  registerSimulatorControlRoutes,
  registerSimulatorStaticRoutes,
} from "./simulator-ui/routes.ts";
import { registerDiagnosticDocumentRoutes } from "./simulator-ui/diagnostic-document-routes.ts";

export interface BuildServerOptions {
  config?: AppConfig;
  backend?: DiagnosticBackend;
  coverage?: CoverageDocument;
  clock?: Clock;
  ids?: IdGenerator;
  logger?: boolean;
  backendName?: string;
  simulatorControl?: SimulatorControl;
}

export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadConfig();
  const clock = options.clock ?? systemClock;
  const ids = options.ids ?? uuidGenerator;
  const coverage = options.coverage ?? (await loadCoverage(config.coveragePath));
  let backend = options.backend;
  let simulatorControl = options.simulatorControl;
  let resolvedBackendName = options.backendName;
  let diagnosticProfile: string | undefined;
  let diagnosticDocumentWorkspace: DiagnosticDocumentWorkspace | undefined;
  let diagnosticSources:
    | Array<{ kind: "odx" | "otx"; version: string; sha256: string }>
    | undefined;
  if (!backend) {
    if (config.backendMode === "odx-otx") {
      const projectPaths = {
        odxPath: config.odxPath,
        otxPath: config.otxPath,
        bindingsPath: config.diagnosticBindingsPath,
        runtimePath: config.runtimeOverlayPath,
      };
      const bundle = await createOdxOtxImportBackend(projectPaths, clock, ids);
      backend = bundle.backend;
      simulatorControl = bundle.simulatorControl;
      resolvedBackendName = "odx-otx-import";
      diagnosticProfile = bundle.profile;
      diagnosticSources = bundle.project.sources;
      diagnosticDocumentWorkspace = new DiagnosticDocumentWorkspace(
        projectPaths,
        Object.fromEntries(
          bundle.project.sources.map((source) => [source.kind, source.sha256]),
        ),
      );
    } else {
      const simulator = new SimulatorBackend(
        await loadScenario(config.scenarioPath),
        clock,
        ids,
      );
      backend = simulator;
      simulatorControl = simulator;
      resolvedBackendName = "scenario";
    }
  }

  const app = Fastify({
    logger: options.logger === false ? false : createLoggerOptions(config.logLevel),
    genReqId: () => randomUUID(),
  });
  installErrorHandler(app);
  registerSimulatorStaticRoutes(app);

  app.get("/healthz", async () => ({ status: "ok" }));
  const backendName = resolvedBackendName ?? (options.backend ? "custom" : "scenario");
  app.get("/readyz", async () => ({
    status: "ready",
    backend: backendName,
    ...(diagnosticProfile === undefined
      ? {}
      : {
          diagnosticModel: {
            profile: diagnosticProfile,
            validation: "metadata-subset",
            sources: diagnosticSources,
          },
        }),
  }));

  await app.register(async (protectedApi) => {
    protectedApi.addHook("preHandler", createAuthHook(config.authMode, config.devToken));
    const operations = new OperationService(backend);
    registerCapabilityRoutes(protectedApi, coverage);
    registerEntityRoutes(protectedApi, backend);
    registerFaultRoutes(protectedApi, backend);
    registerDataRoutes(protectedApi, backend);
    registerOperationRoutes(protectedApi, operations);
    if (simulatorControl) {
      registerSimulatorControlRoutes(protectedApi, simulatorControl);
    }
    if (diagnosticDocumentWorkspace) {
      registerDiagnosticDocumentRoutes(protectedApi, diagnosticDocumentWorkspace);
    }
  });

  return app;
}

