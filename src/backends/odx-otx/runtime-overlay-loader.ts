import { parse } from "yaml";
import type {
  RuntimeComponentState,
  RuntimeFaultRule,
  RuntimeFaultState,
  RuntimeOperationState,
  RuntimeOverlay,
  RuntimeSimulation,
} from "./model.ts";
import { ODX_OTX_IMPORT_PROFILE } from "./model.ts";
import { MAX_IMPORT_YAML_BYTES, readSafeTextFile } from "./safe-file.ts";
import type { SignalSimulation } from "../simulator/scenario-loader.ts";
import {
  assertOnlyKeys,
  assertUnique,
  requireArray,
  requireFiniteNumber,
  requireNonNegativeInteger,
  requireRecord,
  requireString,
} from "./validation.ts";

function optionalNumber(value: unknown, path: string): number | undefined {
  return value === undefined ? undefined : requireFiniteNumber(value, path);
}

function parseSimulationDefinition(value: unknown, path: string): SignalSimulation {
  const record = requireRecord(value, path);
  const kind = requireString(record.kind, `${path}.kind`);
  if (kind === "linear") {
    assertOnlyKeys(record, ["kind", "ratePerSecond", "min", "max"], path);
    const min = optionalNumber(record.min, `${path}.min`);
    const max = optionalNumber(record.max, `${path}.max`);
    if (min !== undefined && max !== undefined && min > max) {
      throw new Error(`${path}.min must be less than or equal to max`);
    }
    return {
      kind,
      ratePerSecond: requireFiniteNumber(record.ratePerSecond, `${path}.ratePerSecond`),
      ...(min === undefined ? {} : { min }),
      ...(max === undefined ? {} : { max }),
    };
  }
  if (kind === "sine") {
    assertOnlyKeys(
      record,
      ["kind", "amplitude", "periodMs", "phaseRadians", "min", "max"],
      path,
    );
    const periodMs = requireFiniteNumber(record.periodMs, `${path}.periodMs`);
    if (periodMs <= 0) {
      throw new Error(`${path}.periodMs must be greater than zero`);
    }
    const min = optionalNumber(record.min, `${path}.min`);
    const max = optionalNumber(record.max, `${path}.max`);
    if (min !== undefined && max !== undefined && min > max) {
      throw new Error(`${path}.min must be less than or equal to max`);
    }
    const phaseRadians = optionalNumber(record.phaseRadians, `${path}.phaseRadians`);
    return {
      kind,
      amplitude: requireFiniteNumber(record.amplitude, `${path}.amplitude`),
      periodMs,
      ...(phaseRadians === undefined ? {} : { phaseRadians }),
      ...(min === undefined ? {} : { min }),
      ...(max === undefined ? {} : { max }),
    };
  }
  throw new Error(`${path}.kind '${kind}' is not supported`);
}

function parseSimulation(value: unknown, path: string): RuntimeSimulation {
  const record = requireRecord(value, path);
  assertOnlyKeys(record, ["resourceId", "definition"], path);
  return {
    resourceId: requireString(record.resourceId, `${path}.resourceId`),
    definition: parseSimulationDefinition(record.definition, `${path}.definition`),
  };
}

function parseFaultState(value: unknown, path: string): RuntimeFaultState {
  const record = requireRecord(value, path);
  assertOnlyKeys(record, ["id", "status"], path);
  const status = requireString(record.status, `${path}.status`);
  if (status !== "active" && status !== "stored") {
    throw new Error(`${path}.status must be 'active' or 'stored'`);
  }
  return { id: requireString(record.id, `${path}.id`), status };
}

function parseFaultRule(value: unknown, path: string): RuntimeFaultRule {
  const record = requireRecord(value, path);
  assertOnlyKeys(record, ["id", "resourceId", "operator", "threshold", "faultId"], path);
  const operator = requireString(record.operator, `${path}.operator`);
  if (operator !== "gt" && operator !== "gte" && operator !== "lt" && operator !== "lte") {
    throw new Error(`${path}.operator '${operator}' is not supported`);
  }
  return {
    id: requireString(record.id, `${path}.id`),
    resourceId: requireString(record.resourceId, `${path}.resourceId`),
    operator,
    threshold: requireFiniteNumber(record.threshold, `${path}.threshold`),
    faultId: requireString(record.faultId, `${path}.faultId`),
  };
}

function parseComponent(value: unknown, path: string): RuntimeComponentState {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    ["id", "behavior", "values", "faults", "simulations", "faultRules"],
    path,
  );
  const behavior = requireString(record.behavior, `${path}.behavior`);
  if (behavior !== "online" && behavior !== "offline" && behavior !== "timeout") {
    throw new Error(`${path}.behavior '${behavior}' is not supported`);
  }
  const values = requireRecord(record.values, `${path}.values`);
  const faults = requireArray(record.faults, `${path}.faults`).map((item, index) =>
    parseFaultState(item, `${path}.faults[${index}]`),
  );
  const simulations =
    record.simulations === undefined
      ? []
      : requireArray(record.simulations, `${path}.simulations`).map((item, index) =>
          parseSimulation(item, `${path}.simulations[${index}]`),
        );
  const faultRules =
    record.faultRules === undefined
      ? []
      : requireArray(record.faultRules, `${path}.faultRules`).map((item, index) =>
          parseFaultRule(item, `${path}.faultRules[${index}]`),
        );
  assertUnique(faults, (item) => item.id, `${path}.faults`);
  assertUnique(simulations, (item) => item.resourceId, `${path}.simulations`);
  assertUnique(faultRules, (item) => item.id, `${path}.faultRules`);
  return {
    id: requireString(record.id, `${path}.id`),
    behavior,
    values: structuredClone(values),
    faults,
    simulations,
    faultRules,
  };
}

function parseOperation(value: unknown, path: string): RuntimeOperationState {
  const record = requireRecord(value, path);
  assertOnlyKeys(record, ["id", "durationMs", "result"], path);
  return {
    id: requireString(record.id, `${path}.id`),
    durationMs: requireNonNegativeInteger(record.durationMs, `${path}.durationMs`),
    ...(record.result === undefined ? {} : { result: structuredClone(record.result) }),
  };
}

export function parseRuntimeOverlay(value: unknown): RuntimeOverlay {
  const record = requireRecord(value, "runtime");
  assertOnlyKeys(record, ["profile", "components", "operations"], "runtime");
  const profile = requireString(record.profile, "runtime.profile");
  if (profile !== ODX_OTX_IMPORT_PROFILE) {
    throw new Error(`runtime.profile must be '${ODX_OTX_IMPORT_PROFILE}'`);
  }
  const components = requireArray(record.components, "runtime.components").map(
    (item, index) => parseComponent(item, `runtime.components[${index}]`),
  );
  const operations = requireArray(record.operations, "runtime.operations").map(
    (item, index) => parseOperation(item, `runtime.operations[${index}]`),
  );
  assertUnique(components, (item) => item.id, "runtime.components");
  assertUnique(operations, (item) => item.id, "runtime.operations");
  return { profile: ODX_OTX_IMPORT_PROFILE, components, operations };
}

export async function loadRuntimeOverlay(path: string): Promise<RuntimeOverlay> {
  return parseRuntimeOverlay(
    parse(await readSafeTextFile(path, MAX_IMPORT_YAML_BYTES, "YAML")),
  );
}
