import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Clock, IdGenerator } from "../src/core/runtime.ts";
import type { AppConfig } from "../src/platform/config.ts";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export class FakeClock implements Clock {
  #current: Date;

  constructor(initial = "2026-12-03T00:00:00.000Z") {
    this.#current = new Date(initial);
  }

  now(): Date {
    return new Date(this.#current);
  }

  advance(milliseconds: number): void {
    this.#current = new Date(this.#current.getTime() + milliseconds);
  }
}

export class SequenceIdGenerator implements IdGenerator {
  #nextValue = 1;

  next(prefix: string): string {
    const value = String(this.#nextValue).padStart(4, "0");
    this.#nextValue += 1;
    return `${prefix}-${value}`;
  }
}

export function pathFromRoot(path: string): string {
  return resolve(repositoryRoot, path);
}

export function testConfig(scenario = "scenarios/demo.yaml"): AppConfig {
  return {
    host: "127.0.0.1",
    port: 3000,
    scenarioPath: pathFromRoot(scenario),
    coveragePath: pathFromRoot("spec/coverage.yaml"),
    logLevel: "silent",
    authMode: "dev",
    devToken: "test-token",
  };
}

export const authHeaders = {
  authorization: "Bearer test-token",
};

