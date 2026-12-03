import { resolve } from "node:path";

export type AuthMode = "dev" | "off";

export interface AppConfig {
  host: string;
  port: number;
  scenarioPath: string;
  coveragePath: string;
  logLevel: string;
  authMode: AuthMode;
  devToken: string;
}

function isLoopbackHost(host: string): boolean {
  return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

function parsePort(value: string | undefined): number {
  const port = Number(value ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`PORT must be an integer between 1 and 65535; received ${value}`);
  }
  return port;
}

function parseAuthMode(value: string | undefined): AuthMode {
  const mode = value ?? "dev";
  if (mode !== "dev" && mode !== "off") {
    throw new Error(`AUTH_MODE must be 'dev' or 'off'; received ${value}`);
  }
  return mode;
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): AppConfig {
  const host = env.HOST ?? "127.0.0.1";
  const authMode = parseAuthMode(env.AUTH_MODE);
  const devToken = env.SOVD_DEV_TOKEN ?? "dev-token";

  if (!isLoopbackHost(host) && authMode === "off") {
    throw new Error("AUTH_MODE=off is only allowed on a loopback HOST");
  }
  if (!isLoopbackHost(host) && devToken === "dev-token") {
    throw new Error("Set a non-default SOVD_DEV_TOKEN before binding to a non-loopback HOST");
  }

  return {
    host,
    port: parsePort(env.PORT),
    scenarioPath: resolve(cwd, env.SCENARIO_PATH ?? "scenarios/demo.yaml"),
    coveragePath: resolve(cwd, env.COVERAGE_PATH ?? "spec/coverage.yaml"),
    logLevel: env.LOG_LEVEL ?? "info",
    authMode,
    devToken,
  };
}

