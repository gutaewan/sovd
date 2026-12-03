import { parse } from "yaml";
import type {
  DataBinding,
  DiagnosticBindings,
  EntityBinding,
  FaultBinding,
  OperationBinding,
} from "./model.ts";
import { ODX_OTX_IMPORT_PROFILE } from "./model.ts";
import { MAX_IMPORT_YAML_BYTES, readSafeTextFile } from "./safe-file.ts";
import {
  assertOnlyKeys,
  assertUnique,
  requireArray,
  requireRecord,
  requireString,
} from "./validation.ts";

function parseDataBinding(value: unknown, path: string): DataBinding {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    ["id", "odxDopRef", "readServiceRef", "writeServiceRef"],
    path,
  );
  const writeServiceRef =
    record.writeServiceRef === undefined
      ? undefined
      : requireString(record.writeServiceRef, `${path}.writeServiceRef`);
  return {
    id: requireString(record.id, `${path}.id`),
    odxDopRef: requireString(record.odxDopRef, `${path}.odxDopRef`),
    readServiceRef: requireString(record.readServiceRef, `${path}.readServiceRef`),
    ...(writeServiceRef === undefined ? {} : { writeServiceRef }),
  };
}

function parseFaultBinding(value: unknown, path: string): FaultBinding {
  const record = requireRecord(value, path);
  assertOnlyKeys(record, ["id", "odxDtcRef", "severity"], path);
  const severity = requireString(record.severity, `${path}.severity`);
  if (severity !== "info" && severity !== "warning" && severity !== "critical") {
    throw new Error(`${path}.severity '${severity}' is not supported`);
  }
  return {
    id: requireString(record.id, `${path}.id`),
    odxDtcRef: requireString(record.odxDtcRef, `${path}.odxDtcRef`),
    severity,
  };
}

function parseEntityBinding(value: unknown, path: string): EntityBinding {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    ["id", "odxVariantRef", "faultServices", "data", "faults"],
    path,
  );
  const data = requireArray(record.data, `${path}.data`).map((item, index) =>
    parseDataBinding(item, `${path}.data[${index}]`),
  );
  const faults = requireArray(record.faults, `${path}.faults`).map((item, index) =>
    parseFaultBinding(item, `${path}.faults[${index}]`),
  );
  assertUnique(data, (item) => item.id, `${path}.data`);
  assertUnique(data, (item) => item.odxDopRef, `${path}.data refs`);
  assertUnique(faults, (item) => item.id, `${path}.faults`);
  assertUnique(faults, (item) => item.odxDtcRef, `${path}.fault refs`);
  let faultServices: EntityBinding["faultServices"];
  if (record.faultServices !== undefined) {
    const services = requireRecord(record.faultServices, `${path}.faultServices`);
    assertOnlyKeys(services, ["readServiceRef", "clearServiceRef"], `${path}.faultServices`);
    faultServices = {
      readServiceRef: requireString(
        services.readServiceRef,
        `${path}.faultServices.readServiceRef`,
      ),
      clearServiceRef: requireString(
        services.clearServiceRef,
        `${path}.faultServices.clearServiceRef`,
      ),
    };
  }
  if (faults.length > 0 && faultServices === undefined) {
    throw new Error(`${path}.faultServices is required when faults are bound`);
  }
  return {
    id: requireString(record.id, `${path}.id`),
    odxVariantRef: requireString(record.odxVariantRef, `${path}.odxVariantRef`),
    ...(faultServices === undefined ? {} : { faultServices }),
    data,
    faults,
  };
}

function parseOperationBinding(value: unknown, path: string): OperationBinding {
  const record = requireRecord(value, path);
  assertOnlyKeys(
    record,
    ["id", "entityId", "odxServiceRef", "otxProcedureRef"],
    path,
  );
  return {
    id: requireString(record.id, `${path}.id`),
    entityId: requireString(record.entityId, `${path}.entityId`),
    odxServiceRef: requireString(record.odxServiceRef, `${path}.odxServiceRef`),
    otxProcedureRef: requireString(record.otxProcedureRef, `${path}.otxProcedureRef`),
  };
}

export function parseDiagnosticBindings(value: unknown): DiagnosticBindings {
  const record = requireRecord(value, "bindings");
  assertOnlyKeys(record, ["profile", "projectName", "entities", "operations"], "bindings");
  const profile = requireString(record.profile, "bindings.profile");
  if (profile !== ODX_OTX_IMPORT_PROFILE) {
    throw new Error(`bindings.profile must be '${ODX_OTX_IMPORT_PROFILE}'`);
  }
  const entities = requireArray(record.entities, "bindings.entities").map((item, index) =>
    parseEntityBinding(item, `bindings.entities[${index}]`),
  );
  const operations = requireArray(record.operations, "bindings.operations").map(
    (item, index) => parseOperationBinding(item, `bindings.operations[${index}]`),
  );
  if (entities.length === 0) {
    throw new Error("bindings.entities must not be empty");
  }
  assertUnique(entities, (item) => item.id, "bindings.entities");
  assertUnique(entities, (item) => item.odxVariantRef, "bindings entity refs");
  assertUnique(operations, (item) => item.id, "bindings.operations");
  assertUnique(operations, (item) => item.otxProcedureRef, "bindings operation refs");
  return {
    profile: ODX_OTX_IMPORT_PROFILE,
    projectName: requireString(record.projectName, "bindings.projectName"),
    entities,
    operations,
  };
}

export async function loadDiagnosticBindings(path: string): Promise<DiagnosticBindings> {
  return parseDiagnosticBindings(
    parse(await readSafeTextFile(path, MAX_IMPORT_YAML_BYTES, "YAML")),
  );
}
