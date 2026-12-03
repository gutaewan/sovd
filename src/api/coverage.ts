import { readFile } from "node:fs/promises";
import { parse } from "yaml";

export type CoverageStatus = "simulated" | "deferred" | "excluded";
export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

export interface CoverageOperation {
  id: string;
  method?: HttpMethod;
  path?: string;
  status: CoverageStatus;
}

export interface CoverageDocument {
  schemaVersion: number;
  profile: string;
  baseline: string;
  operations: CoverageOperation[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOperation(value: unknown, index: number): CoverageOperation {
  if (!isRecord(value)) {
    throw new Error(`coverage.operations[${index}] must be an object`);
  }
  const { id, method, path, status } = value;
  if (typeof id !== "string" || id.length === 0) {
    throw new Error(`coverage.operations[${index}].id must be a non-empty string`);
  }
  if (status !== "simulated" && status !== "deferred" && status !== "excluded") {
    throw new Error(`coverage.operations[${index}].status is invalid`);
  }
  if (
    method !== undefined &&
    method !== "GET" &&
    method !== "POST" &&
    method !== "PUT" &&
    method !== "DELETE"
  ) {
    throw new Error(`coverage.operations[${index}].method is invalid`);
  }
  if (path !== undefined && typeof path !== "string") {
    throw new Error(`coverage.operations[${index}].path must be a string`);
  }
  if (status === "simulated" && (method === undefined || path === undefined)) {
    throw new Error(`simulated operation '${id}' must define method and path`);
  }
  return {
    id,
    status,
    ...(method === undefined ? {} : { method }),
    ...(path === undefined ? {} : { path }),
  };
}

export function parseCoverage(value: unknown): CoverageDocument {
  if (!isRecord(value)) {
    throw new Error("coverage must be an object");
  }
  const { schemaVersion, profile, baseline, operations } = value;
  if (!Number.isInteger(schemaVersion)) {
    throw new Error("coverage.schemaVersion must be an integer");
  }
  if (typeof profile !== "string" || profile.length === 0) {
    throw new Error("coverage.profile must be a non-empty string");
  }
  if (typeof baseline !== "string" || baseline.length === 0) {
    throw new Error("coverage.baseline must be a non-empty string");
  }
  if (!Array.isArray(operations)) {
    throw new Error("coverage.operations must be an array");
  }
  const parsedOperations = operations.map(parseOperation);
  const ids = new Set<string>();
  for (const operation of parsedOperations) {
    if (ids.has(operation.id)) {
      throw new Error(`coverage contains duplicate operation id '${operation.id}'`);
    }
    ids.add(operation.id);
  }
  return {
    schemaVersion: Number(schemaVersion),
    profile,
    baseline,
    operations: parsedOperations,
  };
}

export async function loadCoverage(path: string): Promise<CoverageDocument> {
  const source = await readFile(path, "utf8");
  return parseCoverage(parse(source));
}

