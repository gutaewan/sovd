import type { OperationControl } from "./backend.ts";
import type { Execution, OperationDefinition } from "./types.ts";

export class OperationService {
  readonly #operations: OperationControl;

  constructor(operations: OperationControl) {
    this.#operations = operations;
  }

  list(entityId: string): Promise<OperationDefinition[]> {
    return this.#operations.listOperations(entityId);
  }

  start(entityId: string, operationId: string): Promise<Execution> {
    return this.#operations.startOperation(entityId, operationId);
  }

  get(
    entityId: string,
    operationId: string,
    executionId: string,
  ): Promise<Execution> {
    return this.#operations.getExecution(entityId, operationId, executionId);
  }
}

