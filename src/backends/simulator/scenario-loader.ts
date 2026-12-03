import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import type {
  DataResource,
  EntityType,
  Fault,
  OperationDefinition,
} from "../../core/types.ts";

export type ScenarioBehavior = "online" | "offline" | "timeout";

export interface ScenarioOperation extends OperationDefinition {
  durationMs: number;
  result?: unknown;
}

export interface ScenarioEntity {
  id: string;
  type: EntityType;
  name: string;
  behavior: ScenarioBehavior;
  faults: Fault[];
  data: DataResource[];
  operations: ScenarioOperation[];
}

export interface Scenario {
  name: string;
  entities: ScenarioEntity[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${path} must be an object`);
  }
  return value;
}

function requireArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`${path} must be an array`);
  }
  return value;
}

function requireString(value: unknown, path: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${path} must be a non-empty string`);
  }
  return value;
}

function requireBoolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`${path} must be a boolean`);
  }
  return value;
}

function assertOnlyKeys(
  record: Record<string, unknown>,
  allowedKeys: readonly string[],
  path: string,
): void {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new Error(`${path}.${key} is not allowed`);
    }
  }
}

function assertUniqueIds(items: Array<{ id: string }>, path: string): void {
  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) {
      throw new Error(`${path} contains duplicate id '${item.id}'`);
    }
    ids.add(item.id);
  }
}

function parseFault(value: unknown, path: string): Fault {
  const record = requireRecord(value, path);
  assertOnlyKeys(record, ["id", "code", "name", "severity", "status"], path);
  const severity = requireString(record.severity, `${path}.severity`);
  const status = requireString(record.status, `${path}.status`);
  if (severity !== "info" && severity !== "warning" && severity !== "critical") {
    throw new Error(`${path}.severity is invalid`);
  }
  if (status !== "active" && status !== "stored") {
    throw new Error(`${path}.status is invalid`);
  }
  return {
    id: requireString(record.id, `${path}.id`),
    code: requireString(record.code, `${path}.code`),
    name: requireString(record.name, `${path}.name`),
    severity,
    status,
  };
}

function parseDataResource(value: unknown, path: string): DataResource {
  const record = requireRecord(value, path);
  assertOnlyKeys(record, ["id", "name", "value", "unit", "writable"], path);
  if (!("value" in record)) {
    throw new Error(`${path}.value is required`);
  }
  const unit = record.unit;
  if (unit !== undefined && typeof unit !== "string") {
    throw new Error(`${path}.unit must be a string when present`);
  }
  return {
    id: requireString(record.id, `${path}.id`),
    name: requireString(record.name, `${path}.name`),
    value: structuredClone(record.value),
    ...(unit === undefined ? {} : { unit }),
    writable: requireBoolean(record.writable, `${path}.writable`),
  };
}

function parseOperation(value: unknown, path: string): ScenarioOperation {
  const record = requireRecord(value, path);
  assertOnlyKeys(record, ["id", "name", "durationMs", "result"], path);
  const durationMs = record.durationMs;
  if (!Number.isInteger(durationMs) || Number(durationMs) < 0) {
    throw new Error(`${path}.durationMs must be a non-negative integer`);
  }
  return {
    id: requireString(record.id, `${path}.id`),
    name: requireString(record.name, `${path}.name`),
    durationMs: Number(durationMs),
    ...(record.result === undefined ? {} : { result: structuredClone(record.result) }),
  };
}

function parseEntity(value: unknown, path: string): ScenarioEntity {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    ["id", "type", "name", "behavior", "faults", "data", "operations"],
    path,
  );
  const type = requireString(record.type, `${path}.type`);
  const behavior = requireString(record.behavior, `${path}.behavior`);
  if (type !== "component") {
    throw new Error(`${path}.type must be 'component'`);
  }
  if (behavior !== "online" && behavior !== "offline" && behavior !== "timeout") {
    throw new Error(`${path}.behavior is invalid`);
  }
  const entity: ScenarioEntity = {
    id: requireString(record.id, `${path}.id`),
    type,
    name: requireString(record.name, `${path}.name`),
    behavior,
    faults: requireArray(record.faults, `${path}.faults`).map((item, index) =>
      parseFault(item, `${path}.faults[${index}]`),
    ),
    data: requireArray(record.data, `${path}.data`).map((item, index) =>
      parseDataResource(item, `${path}.data[${index}]`),
    ),
    operations: requireArray(record.operations, `${path}.operations`).map(
      (item, index) => parseOperation(item, `${path}.operations[${index}]`),
    ),
  };
  assertUniqueIds(entity.faults, `${path}.faults`);
  assertUniqueIds(entity.data, `${path}.data`);
  assertUniqueIds(entity.operations, `${path}.operations`);
  return entity;
}

export function parseScenario(value: unknown): Scenario {
  const record = requireRecord(value, "scenario");
  assertOnlyKeys(record, ["name", "entities"], "scenario");
  const entities = requireArray(record.entities, "scenario.entities").map(
    (item, index) => parseEntity(item, `scenario.entities[${index}]`),
  );
  assertUniqueIds(entities, "scenario.entities");
  return {
    name: requireString(record.name, "scenario.name"),
    entities,
  };
}

export async function loadScenario(path: string): Promise<Scenario> {
  const source = await readFile(path, "utf8");
  return parseScenario(parse(source));
}

