import { SimulatorBackend } from "../simulator/index.ts";
import type { Scenario } from "../simulator/scenario-loader.ts";
import type { Clock, IdGenerator } from "../../core/runtime.ts";
import type { DiagnosticProject, OdxOtxProjectPaths } from "./model.ts";
import { loadDiagnosticProject } from "./project-loader.ts";
import { projectToScenario } from "./project-to-scenario.ts";

export interface OdxOtxImportBackendBundle {
  profile: "odx-otx-import-v1";
  project: DiagnosticProject;
  scenario: Scenario;
  backend: SimulatorBackend;
  simulatorControl: SimulatorBackend;
}

export async function createOdxOtxImportBackend(
  paths: OdxOtxProjectPaths,
  clock: Clock,
  ids: IdGenerator,
): Promise<OdxOtxImportBackendBundle> {
  const project = await loadDiagnosticProject(paths);
  const scenario = projectToScenario(project);
  const backend = new SimulatorBackend(scenario, clock, ids);
  return {
    profile: "odx-otx-import-v1",
    project,
    scenario,
    backend,
    simulatorControl: backend,
  };
}

export { loadDiagnosticProject, buildDiagnosticProject } from "./project-loader.ts";
export { projectToScenario } from "./project-to-scenario.ts";
export { parseOdxMetadata, loadOdxMetadata } from "./odx-loader.ts";
export { parseOtxMetadata, loadOtxMetadata } from "./otx-loader.ts";
export { parseDiagnosticBindings, loadDiagnosticBindings } from "./binding-loader.ts";
export { parseRuntimeOverlay, loadRuntimeOverlay } from "./runtime-overlay-loader.ts";
export { ODX_OTX_IMPORT_PROFILE } from "./model.ts";
export { DiagnosticDocumentWorkspace } from "./document-workspace.ts";
export type * from "./document-workspace.ts";
export type * from "./model.ts";
