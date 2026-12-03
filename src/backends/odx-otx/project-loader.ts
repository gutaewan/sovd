import type {
  DiagnosticDataDefinition,
  DiagnosticEntity,
  DiagnosticFaultDefinition,
  DiagnosticProcedure,
  DiagnosticProject,
  OdxOtxProjectInput,
  OdxOtxProjectPaths,
} from "./model.ts";
import { ODX_OTX_IMPORT_PROFILE } from "./model.ts";
import { loadDiagnosticBindings } from "./binding-loader.ts";
import { loadOdxMetadata } from "./odx-loader.ts";
import { loadOtxMetadata } from "./otx-loader.ts";
import { loadRuntimeOverlay } from "./runtime-overlay-loader.ts";
import {
  requireExactSet,
  requireMapEntry,
} from "./validation.ts";

function requireSemantic(
  service: { semantic: string },
  expected: string,
  path: string,
): void {
  if (service.semantic !== expected) {
    throw new Error(
      `${path} must reference an ODX service with semantic '${expected}', received '${service.semantic}'`,
    );
  }
}

function validateValue(
  value: unknown,
  definition: DiagnosticDataDefinition,
  path: string,
): void {
  if (definition.valueType === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(`${path} must be a finite number`);
    }
  } else if (definition.valueType === "integer") {
    if (!Number.isInteger(value)) {
      throw new Error(`${path} must be an integer`);
    }
  } else if (definition.valueType === "string") {
    if (typeof value !== "string") {
      throw new Error(`${path} must be a string`);
    }
  } else if (typeof value !== "boolean") {
    throw new Error(`${path} must be a boolean`);
  }
  if (typeof value === "number") {
    if (definition.min !== undefined && value < definition.min) {
      throw new Error(`${path} must be greater than or equal to ${definition.min}`);
    }
    if (definition.max !== undefined && value > definition.max) {
      throw new Error(`${path} must be less than or equal to ${definition.max}`);
    }
  }
}

function buildEntities(input: OdxOtxProjectInput): DiagnosticEntity[] {
  const odxEntityByRef = new Map(input.odx.entities.map((item) => [item.ref, item]));
  return input.bindings.entities.map((binding, index) => {
    const path = `bindings.entities[${index}]`;
    const odxEntity = requireMapEntry(
      odxEntityByRef,
      binding.odxVariantRef,
      `${path}.odxVariantRef`,
    );
    const dopByRef = new Map(
      odxEntity.dataObjectProperties.map((item) => [item.ref, item]),
    );
    const serviceByRef = new Map(odxEntity.services.map((item) => [item.ref, item]));
    const faultByRef = new Map(odxEntity.faults.map((item) => [item.ref, item]));
    if (binding.faultServices !== undefined) {
      const readFaults = requireMapEntry(
        serviceByRef,
        binding.faultServices.readServiceRef,
        `${path}.faultServices.readServiceRef`,
      );
      const clearFaults = requireMapEntry(
        serviceByRef,
        binding.faultServices.clearServiceRef,
        `${path}.faultServices.clearServiceRef`,
      );
      requireSemantic(readFaults, "DTC", `${path}.faultServices.readServiceRef`);
      requireSemantic(clearFaults, "DTC", `${path}.faultServices.clearServiceRef`);
    }
    const data: DiagnosticDataDefinition[] = binding.data.map((item, dataIndex) => {
      const itemPath = `${path}.data[${dataIndex}]`;
      const dop = requireMapEntry(dopByRef, item.odxDopRef, `${itemPath}.odxDopRef`);
      const readService = requireMapEntry(
        serviceByRef,
        item.readServiceRef,
        `${itemPath}.readServiceRef`,
      );
      requireSemantic(readService, "CURRENTDATA", `${itemPath}.readServiceRef`);
      if (!readService.positiveResponseDopRefs.includes(dop.ref)) {
        throw new Error(
          `${itemPath}.readServiceRef does not return ODX DOP '${dop.ref}'`,
        );
      }
      if (item.writeServiceRef !== undefined) {
        const writeService = requireMapEntry(
          serviceByRef,
          item.writeServiceRef,
          `${itemPath}.writeServiceRef`,
        );
        requireSemantic(writeService, "CONFIGDATA", `${itemPath}.writeServiceRef`);
        if (!writeService.requestDopRefs.includes(dop.ref)) {
          throw new Error(
            `${itemPath}.writeServiceRef does not accept ODX DOP '${dop.ref}'`,
          );
        }
      }
      return {
        id: item.id,
        name: dop.name,
        odxRef: dop.ref,
        dopRef: dop.ref,
        readServiceRef: item.readServiceRef,
        ...(item.writeServiceRef === undefined
          ? {}
          : { writeServiceRef: item.writeServiceRef }),
        valueType: dop.valueType,
        ...(dop.unit === undefined ? {} : { unit: dop.unit }),
        ...(dop.min === undefined ? {} : { min: dop.min }),
        ...(dop.max === undefined ? {} : { max: dop.max }),
      };
    });
    const faults: DiagnosticFaultDefinition[] = binding.faults.map(
      (item, faultIndex) => {
        const dtc = requireMapEntry(
          faultByRef,
          item.odxDtcRef,
          `${path}.faults[${faultIndex}].odxDtcRef`,
        );
        return {
          id: item.id,
          odxRef: dtc.ref,
          code: dtc.code,
          name: dtc.name,
          severity: item.severity,
        };
      },
    );
    return {
      id: binding.id,
      name: odxEntity.name,
      odxVariantRef: odxEntity.ref,
      data,
      faults,
    };
  });
}

function buildProcedures(
  input: OdxOtxProjectInput,
  entities: DiagnosticEntity[],
): DiagnosticProcedure[] {
  const entityIds = new Set(entities.map((item) => item.id));
  const odxEntityByBindingId = new Map(
    input.bindings.entities.map((binding) => [
      binding.id,
      requireMapEntry(
        new Map(input.odx.entities.map((entity) => [entity.ref, entity])),
        binding.odxVariantRef,
        `binding entity '${binding.id}'`,
      ),
    ]),
  );
  const procedureByRef = new Map(input.otx.procedures.map((item) => [item.ref, item]));
  return input.bindings.operations.map((binding, index) => {
    if (!entityIds.has(binding.entityId)) {
      throw new Error(
        `bindings.operations[${index}].entityId references unknown id '${binding.entityId}'`,
      );
    }
    const procedure = requireMapEntry(
      procedureByRef,
      binding.otxProcedureRef,
      `bindings.operations[${index}].otxProcedureRef`,
    );
    const odxEntity = requireMapEntry(
      odxEntityByBindingId,
      binding.entityId,
      `bindings.operations[${index}].entityId`,
    );
    const operationService = requireMapEntry(
      new Map(odxEntity.services.map((service) => [service.ref, service])),
      binding.odxServiceRef,
      `bindings.operations[${index}].odxServiceRef`,
    );
    requireSemantic(
      operationService,
      "ROUTINE",
      `bindings.operations[${index}].odxServiceRef`,
    );
    return {
      id: binding.id,
      name: procedure.name,
      entityId: binding.entityId,
      odxServiceRef: binding.odxServiceRef,
      otxProcedureRef: procedure.ref,
    };
  });
}

function validateRuntime(project: DiagnosticProject): void {
  const entityById = new Map(project.entities.map((item) => [item.id, item]));
  requireExactSet(
    project.runtime.components.map((item) => item.id),
    entityById.keys(),
    "runtime.components",
  );
  for (const component of project.runtime.components) {
    const entity = requireMapEntry(entityById, component.id, "runtime.components");
    const dataById = new Map(entity.data.map((item) => [item.id, item]));
    const faultById = new Map(entity.faults.map((item) => [item.id, item]));
    requireExactSet(Object.keys(component.values), dataById.keys(), `runtime '${component.id}' values`);
    for (const [id, value] of Object.entries(component.values)) {
      validateValue(
        value,
        requireMapEntry(dataById, id, `runtime '${component.id}' values`),
        `runtime '${component.id}' value '${id}'`,
      );
    }
    const activeFaults = new Set<string>();
    for (const fault of component.faults) {
      requireMapEntry(faultById, fault.id, `runtime '${component.id}' faults`);
      activeFaults.add(fault.id);
    }
    for (const simulation of component.simulations) {
      const definition = requireMapEntry(
        dataById,
        simulation.resourceId,
        `runtime '${component.id}' simulations`,
      );
      if (definition.valueType !== "number" && definition.valueType !== "integer") {
        throw new Error(
          `runtime '${component.id}' simulation '${simulation.resourceId}' requires a numeric DOP`,
        );
      }
    }
    for (const rule of component.faultRules) {
      const definition = requireMapEntry(
        dataById,
        rule.resourceId,
        `runtime '${component.id}' faultRules`,
      );
      if (definition.valueType !== "number" && definition.valueType !== "integer") {
        throw new Error(
          `runtime '${component.id}' fault rule '${rule.id}' requires a numeric DOP`,
        );
      }
      requireMapEntry(faultById, rule.faultId, `runtime '${component.id}' faultRules`);
      if (activeFaults.has(rule.faultId)) {
        throw new Error(
          `runtime '${component.id}' fault rule '${rule.id}' targets an initially active fault`,
        );
      }
    }
  }
  requireExactSet(
    project.runtime.operations.map((item) => item.id),
    project.procedures.map((item) => item.id),
    "runtime.operations",
  );
}

export function buildDiagnosticProject(input: OdxOtxProjectInput): DiagnosticProject {
  if (
    input.odx.profile !== ODX_OTX_IMPORT_PROFILE ||
    input.otx.profile !== ODX_OTX_IMPORT_PROFILE ||
    input.bindings.profile !== ODX_OTX_IMPORT_PROFILE ||
    input.runtime.profile !== ODX_OTX_IMPORT_PROFILE
  ) {
    throw new Error(`all inputs must use profile '${ODX_OTX_IMPORT_PROFILE}'`);
  }
  const entities = buildEntities(input);
  const procedures = buildProcedures(input, entities);
  const project: DiagnosticProject = {
    profile: ODX_OTX_IMPORT_PROFILE,
    name: input.bindings.projectName,
    sources: [
      { kind: "odx", version: input.odx.modelVersion, sha256: input.odx.sha256 },
      { kind: "otx", version: input.otx.documentVersion, sha256: input.otx.sha256 },
    ],
    entities,
    procedures,
    runtime: structuredClone(input.runtime),
  };
  validateRuntime(project);
  return project;
}

export async function loadDiagnosticProject(
  paths: OdxOtxProjectPaths,
): Promise<DiagnosticProject> {
  const [odx, otx, bindings, runtime] = await Promise.all([
    loadOdxMetadata(paths.odxPath),
    loadOtxMetadata(paths.otxPath),
    loadDiagnosticBindings(paths.bindingsPath),
    loadRuntimeOverlay(paths.runtimePath),
  ]);
  return buildDiagnosticProject({ odx, otx, bindings, runtime });
}
