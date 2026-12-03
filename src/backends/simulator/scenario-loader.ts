import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import type {
  EntityType,
  Fault,
  OperationDefinition,
} from "../../core/types.ts";

export type ScenarioBehavior = "online" | "offline" | "timeout";

export interface ScenarioOperation extends OperationDefinition {
  durationMs: number;
  result?: unknown;
}

export type SignalSimulation =
  | {
      kind: "linear";
      ratePerSecond: number;
      min?: number;
      max?: number;
    }
  | {
      kind: "sine";
      amplitude: number;
      periodMs: number;
      phaseRadians?: number;
      min?: number;
      max?: number;
    };

export interface ScenarioDataResource {
  id: string;
  name: string;
  value: unknown;
  unit?: string;
  writable: boolean;
  simulation?: SignalSimulation;
}

export type FaultRuleOperator = "gt" | "gte" | "lt" | "lte";

export interface ScenarioFaultRule {
  id: string;
  resourceId: string;
  operator: FaultRuleOperator;
  threshold: number;
  fault: Fault;
}

export interface ScenarioEntity {
  id: string;
  type: EntityType;
  name: string;
  behavior: ScenarioBehavior;
  faults: Fault[];
  data: ScenarioDataResource[];
  faultRules: ScenarioFaultRule[];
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

function requireNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${path} must be a finite number`);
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

function parseSignalSimulation(value: unknown, path: string): SignalSimulation {
  const record = requireRecord(value, path);
  const kind = requireString(record.kind, `${path}.kind`);
  if (kind === "linear") {
    assertOnlyKeys(record, ["kind", "ratePerSecond", "min", "max"], path);
    const simulation: SignalSimulation = {
      kind,
      ratePerSecond: requireNumber(record.ratePerSecond, `${path}.ratePerSecond`),
      ...(record.min === undefined
        ? {}
        : { min: requireNumber(record.min, `${path}.min`) }),
      ...(record.max === undefined
        ? {}
        : { max: requireNumber(record.max, `${path}.max`) }),
    };
    assertSimulationBounds(simulation, path);
    return simulation;
  }
  if (kind === "sine") {
    assertOnlyKeys(
      record,
      ["kind", "amplitude", "periodMs", "phaseRadians", "min", "max"],
      path,
    );
    const periodMs = requireNumber(record.periodMs, `${path}.periodMs`);
    if (periodMs <= 0) {
      throw new Error(`${path}.periodMs must be greater than zero`);
    }
    const simulation: SignalSimulation = {
      kind,
      amplitude: requireNumber(record.amplitude, `${path}.amplitude`),
      periodMs,
      ...(record.phaseRadians === undefined
        ? {}
        : {
            phaseRadians: requireNumber(
              record.phaseRadians,
              `${path}.phaseRadians`,
            ),
          }),
      ...(record.min === undefined
        ? {}
        : { min: requireNumber(record.min, `${path}.min`) }),
      ...(record.max === undefined
        ? {}
        : { max: requireNumber(record.max, `${path}.max`) }),
    };
    assertSimulationBounds(simulation, path);
    return simulation;
  }
  throw new Error(`${path}.kind is invalid`);
}

function assertSimulationBounds(simulation: SignalSimulation, path: string): void {
  if (
    simulation.min !== undefined &&
    simulation.max !== undefined &&
    simulation.min > simulation.max
  ) {
    throw new Error(`${path}.min must be less than or equal to max`);
  }
}

function parseDataResource(value: unknown, path: string): ScenarioDataResource {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    ["id", "name", "value", "unit", "writable", "simulation"],
    path,
  );
  if (!("value" in record)) {
    throw new Error(`${path}.value is required`);
  }
  const unit = record.unit;
  if (unit !== undefined && typeof unit !== "string") {
    throw new Error(`${path}.unit must be a string when present`);
  }
  const simulation =
    record.simulation === undefined
      ? undefined
      : parseSignalSimulation(record.simulation, `${path}.simulation`);
  if (simulation && (typeof record.value !== "number" || !Number.isFinite(record.value))) {
    throw new Error(`${path}.value must be a finite number when simulation is present`);
  }
  return {
    id: requireString(record.id, `${path}.id`),
    name: requireString(record.name, `${path}.name`),
    value: structuredClone(record.value),
    ...(unit === undefined ? {} : { unit }),
    writable: requireBoolean(record.writable, `${path}.writable`),
    ...(simulation === undefined ? {} : { simulation }),
  };
}

function parseFaultRule(value: unknown, path: string): ScenarioFaultRule {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    ["id", "resourceId", "operator", "threshold", "fault"],
    path,
  );
  const operator = requireString(record.operator, `${path}.operator`);
  if (operator !== "gt" && operator !== "gte" && operator !== "lt" && operator !== "lte") {
    throw new Error(`${path}.operator is invalid`);
  }
  return {
    id: requireString(record.id, `${path}.id`),
    resourceId: requireString(record.resourceId, `${path}.resourceId`),
    operator,
    threshold: requireNumber(record.threshold, `${path}.threshold`),
    fault: parseFault(record.fault, `${path}.fault`),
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
    [
      "id",
      "type",
      "name",
      "behavior",
      "faults",
      "data",
      "faultRules",
      "operations",
    ],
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
    faultRules:
      record.faultRules === undefined
        ? []
        : requireArray(record.faultRules, `${path}.faultRules`).map((item, index) =>
            parseFaultRule(item, `${path}.faultRules[${index}]`),
          ),
    operations: requireArray(record.operations, `${path}.operations`).map(
      (item, index) => parseOperation(item, `${path}.operations[${index}]`),
    ),
  };
  assertUniqueIds(entity.faults, `${path}.faults`);
  assertUniqueIds(entity.data, `${path}.data`);
  assertUniqueIds(entity.faultRules, `${path}.faultRules`);
  assertUniqueIds(entity.operations, `${path}.operations`);
  const dataIds = new Set(entity.data.map((resource) => resource.id));
  const dataById = new Map(entity.data.map((resource) => [resource.id, resource]));
  const faultIds = new Set(entity.faults.map((fault) => fault.id));
  for (const rule of entity.faultRules) {
    if (!dataIds.has(rule.resourceId)) {
      throw new Error(`${path}.faultRules references unknown data '${rule.resourceId}'`);
    }
    if (typeof dataById.get(rule.resourceId)?.value !== "number") {
      throw new Error(
        `${path}.faultRules resource '${rule.resourceId}' must have a numeric value`,
      );
    }
    if (faultIds.has(rule.fault.id)) {
      throw new Error(`${path}.faultRules contains duplicate fault id '${rule.fault.id}'`);
    }
    faultIds.add(rule.fault.id);
  }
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

