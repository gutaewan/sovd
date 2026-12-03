import type { Fault, FaultSeverity, FaultStatus } from "../../core/types.ts";
import type {
  FaultRuleOperator,
  ScenarioBehavior,
  SignalSimulation,
} from "../simulator/scenario-loader.ts";

export const ODX_OTX_IMPORT_PROFILE = "odx-otx-import-v1" as const;

export const ODX_MODEL_VERSION = "2.2.0";
export const ISO_OTX_NAMESPACE = "http://iso.org/OTX/1.0.0";

export type DiagnosticValueType = "number" | "integer" | "string" | "boolean";

export interface SourceFingerprint {
  kind: "odx" | "otx";
  version: string;
  sha256: string;
}

export interface OdxServiceDefinition {
  ref: string;
  name: string;
  semantic: string;
  requestRef: string;
  positiveResponseRefs: string[];
  requestDopRefs: string[];
  positiveResponseDopRefs: string[];
}

export interface OdxDataObjectProperty {
  ref: string;
  name: string;
  valueType: DiagnosticValueType;
  unit?: string;
  min?: number;
  max?: number;
}

export interface OdxFaultDefinition {
  ref: string;
  code: string;
  name: string;
  troubleCode: number;
}

export interface OdxEntityDefinition {
  ref: string;
  shortName: string;
  name: string;
  services: OdxServiceDefinition[];
  dataObjectProperties: OdxDataObjectProperty[];
  faults: OdxFaultDefinition[];
}

/** Project-owned normalized metadata. This is not an ASAM/ISO ODX document. */
export interface OdxImportCatalog {
  profile: typeof ODX_OTX_IMPORT_PROFILE;
  modelVersion: string;
  sha256: string;
  entities: OdxEntityDefinition[];
}

export interface OtxProcedureDefinition {
  ref: string;
  documentRef: string;
  name: string;
  inputCount: 0;
  execution: "runtime-overlay";
}

export interface OtxCatalog {
  profile: typeof ODX_OTX_IMPORT_PROFILE;
  documentId: string;
  documentName: string;
  packageName: string;
  documentVersion: string;
  sha256: string;
  procedures: OtxProcedureDefinition[];
}

export interface DataBinding {
  id: string;
  odxDopRef: string;
  readServiceRef: string;
  writeServiceRef?: string;
}

export interface FaultBinding {
  id: string;
  odxDtcRef: string;
  severity: FaultSeverity;
}

export interface EntityBinding {
  id: string;
  odxVariantRef: string;
  faultServices?: {
    readServiceRef: string;
    clearServiceRef: string;
  };
  data: DataBinding[];
  faults: FaultBinding[];
}

export interface OperationBinding {
  id: string;
  entityId: string;
  odxServiceRef: string;
  otxProcedureRef: string;
}

export interface DiagnosticBindings {
  profile: typeof ODX_OTX_IMPORT_PROFILE;
  projectName: string;
  entities: EntityBinding[];
  operations: OperationBinding[];
}

export interface RuntimeFaultState {
  id: string;
  status: FaultStatus;
}

export interface RuntimeSimulation {
  resourceId: string;
  definition: SignalSimulation;
}

export interface RuntimeFaultRule {
  id: string;
  resourceId: string;
  operator: FaultRuleOperator;
  threshold: number;
  faultId: string;
}

export interface RuntimeComponentState {
  id: string;
  behavior: ScenarioBehavior;
  values: Record<string, unknown>;
  faults: RuntimeFaultState[];
  simulations: RuntimeSimulation[];
  faultRules: RuntimeFaultRule[];
}

export interface RuntimeOperationState {
  id: string;
  durationMs: number;
  result?: unknown;
}

export interface RuntimeOverlay {
  profile: typeof ODX_OTX_IMPORT_PROFILE;
  components: RuntimeComponentState[];
  operations: RuntimeOperationState[];
}

export interface DiagnosticDataDefinition {
  id: string;
  name: string;
  odxRef: string;
  dopRef: string;
  readServiceRef: string;
  writeServiceRef?: string;
  valueType: DiagnosticValueType;
  unit?: string;
  min?: number;
  max?: number;
}

export interface DiagnosticFaultDefinition extends Omit<Fault, "id" | "status"> {
  id: string;
  odxRef: string;
}

export interface DiagnosticEntity {
  id: string;
  name: string;
  odxVariantRef: string;
  data: DiagnosticDataDefinition[];
  faults: DiagnosticFaultDefinition[];
}

export interface DiagnosticProcedure {
  id: string;
  name: string;
  entityId: string;
  odxServiceRef: string;
  otxProcedureRef: string;
}

export interface DiagnosticProject {
  profile: typeof ODX_OTX_IMPORT_PROFILE;
  name: string;
  sources: SourceFingerprint[];
  entities: DiagnosticEntity[];
  procedures: DiagnosticProcedure[];
  runtime: RuntimeOverlay;
}

export interface OdxOtxProjectInput {
  odx: OdxImportCatalog;
  otx: OtxCatalog;
  bindings: DiagnosticBindings;
  runtime: RuntimeOverlay;
}

export interface OdxOtxProjectPaths {
  odxPath: string;
  otxPath: string;
  bindingsPath: string;
  runtimePath: string;
}
