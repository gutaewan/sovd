import type { Fault } from "../../core/types.ts";
import {
  parseScenario,
  type Scenario,
} from "../simulator/scenario-loader.ts";
import type { DiagnosticProject } from "./model.ts";
import { requireMapEntry } from "./validation.ts";

export function projectToScenario(project: DiagnosticProject): Scenario {
  const runtimeByEntity = new Map(
    project.runtime.components.map((item) => [item.id, item]),
  );
  const runtimeByOperation = new Map(
    project.runtime.operations.map((item) => [item.id, item]),
  );
  const proceduresByEntity = new Map<string, typeof project.procedures>();
  for (const procedure of project.procedures) {
    const procedures = proceduresByEntity.get(procedure.entityId) ?? [];
    procedures.push(procedure);
    proceduresByEntity.set(procedure.entityId, procedures);
  }
  return parseScenario({
    name: project.name,
    entities: project.entities.map((entity) => {
      const runtime = requireMapEntry(
        runtimeByEntity,
        entity.id,
        `project entity '${entity.id}'`,
      );
      const faultById = new Map(entity.faults.map((item) => [item.id, item]));
      const activeFaults: Fault[] = runtime.faults.map((item) => {
        const definition = requireMapEntry(
          faultById,
          item.id,
          `runtime entity '${entity.id}' faults`,
        );
        return {
          id: definition.id,
          code: definition.code,
          name: definition.name,
          severity: definition.severity,
          status: item.status,
        };
      });
      const simulationById = new Map(
        runtime.simulations.map((item) => [item.resourceId, item.definition]),
      );
      return {
        id: entity.id,
        type: "component",
        name: entity.name,
        behavior: runtime.behavior,
        faults: activeFaults,
        data: entity.data.map((definition) => ({
          id: definition.id,
          name: definition.name,
          value: structuredClone(runtime.values[definition.id]),
          ...(definition.unit === undefined ? {} : { unit: definition.unit }),
          writable: definition.writeServiceRef !== undefined,
          ...(simulationById.get(definition.id) === undefined
            ? {}
            : { simulation: simulationById.get(definition.id) }),
        })),
        faultRules: runtime.faultRules.map((rule) => {
          const definition = requireMapEntry(
            faultById,
            rule.faultId,
            `runtime entity '${entity.id}' faultRules`,
          );
          return {
            id: rule.id,
            resourceId: rule.resourceId,
            operator: rule.operator,
            threshold: rule.threshold,
            fault: {
              id: definition.id,
              code: definition.code,
              name: definition.name,
              severity: definition.severity,
              status: "active" as const,
            },
          };
        }),
        operations: (proceduresByEntity.get(entity.id) ?? []).map((procedure) => {
          const runtimeOperation = requireMapEntry(
            runtimeByOperation,
            procedure.id,
            `runtime operation '${procedure.id}'`,
          );
          return {
            id: procedure.id,
            name: procedure.name,
            durationMs: runtimeOperation.durationMs,
            ...(runtimeOperation.result === undefined
              ? {}
              : { result: structuredClone(runtimeOperation.result) }),
          };
        }),
      };
    }),
  });
}
