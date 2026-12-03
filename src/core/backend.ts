import type {
  DataResource,
  Entity,
  Execution,
  Fault,
  OperationDefinition,
} from "./types.ts";

export type BackendErrorCode =
  | "not_found"
  | "invalid_argument"
  | "not_supported"
  | "conflict"
  | "offline"
  | "timeout";

export class BackendError extends Error {
  readonly code: BackendErrorCode;

  constructor(code: BackendErrorCode, message: string) {
    super(message);
    this.name = "BackendError";
    this.code = code;
  }
}

export interface EntityCatalog {
  listEntities(): Promise<Entity[]>;
  getEntity(entityId: string): Promise<Entity>;
}

export interface FaultAccess {
  listFaults(entityId: string): Promise<Fault[]>;
  getFault(entityId: string, faultId: string): Promise<Fault>;
  deleteFault(entityId: string, faultId: string): Promise<void>;
}

export interface DataAccess {
  listDataResources(entityId: string): Promise<DataResource[]>;
  getDataResource(entityId: string, resourceId: string): Promise<DataResource>;
  writeDataResource(
    entityId: string,
    resourceId: string,
    value: unknown,
  ): Promise<DataResource>;
}

export interface OperationControl {
  listOperations(entityId: string): Promise<OperationDefinition[]>;
  startOperation(entityId: string, operationId: string): Promise<Execution>;
  getExecution(
    entityId: string,
    operationId: string,
    executionId: string,
  ): Promise<Execution>;
}

export interface DiagnosticBackend
  extends EntityCatalog,
    FaultAccess,
    DataAccess,
    OperationControl {}

