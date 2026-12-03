export type EntityType = "component";
export type EntityAvailability = "online" | "offline";
export type EntityCapability = "faults" | "data" | "operations";

export interface Entity {
  id: string;
  type: EntityType;
  name: string;
  availability: EntityAvailability;
  capabilities: EntityCapability[];
}

export type FaultSeverity = "info" | "warning" | "critical";
export type FaultStatus = "active" | "stored";

export interface Fault {
  id: string;
  code: string;
  name: string;
  severity: FaultSeverity;
  status: FaultStatus;
}

export interface DataResource {
  id: string;
  name: string;
  value: unknown;
  unit?: string;
  writable: boolean;
  timestamp: string;
  quality: DataQuality;
  sequence: number;
}

export type DataQuality = "good" | "uncertain" | "bad";

export interface OperationDefinition {
  id: string;
  name: string;
}

export type ExecutionState = "running" | "succeeded" | "failed";

export interface Execution {
  id: string;
  entityId: string;
  operationId: string;
  state: ExecutionState;
  startedAt: string;
  completedAt?: string;
  result?: unknown;
  error?: {
    code: string;
    message: string;
  };
}

