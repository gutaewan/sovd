import {
  BackendError,
  type DiagnosticBackend,
} from "../../core/backend.ts";
import type { Clock, IdGenerator } from "../../core/runtime.ts";
import type {
  DataResource,
  Entity,
  Execution,
  Fault,
  OperationDefinition,
} from "../../core/types.ts";
import type {
  FaultInjection,
  SimulatorControl,
  SimulatorSnapshot,
} from "./control.ts";
import type { Scenario, ScenarioEntity, ScenarioOperation } from "./scenario-loader.ts";

interface StoredExecution {
  execution: Execution;
  completeAt: number;
  result?: unknown;
}

export class SimulatorBackend implements DiagnosticBackend, SimulatorControl {
  readonly #initialScenario: Scenario;
  readonly #entities: Map<string, ScenarioEntity>;
  readonly #executions = new Map<string, StoredExecution>();
  readonly #clock: Clock;
  readonly #ids: IdGenerator;
  #revision = 0;

  constructor(scenario: Scenario, clock: Clock, ids: IdGenerator) {
    this.#initialScenario = structuredClone(scenario);
    this.#entities = new Map();
    this.#clock = clock;
    this.#ids = ids;
    this.#restoreEntities();
  }

  async listEntities(): Promise<Entity[]> {
    return [...this.#entities.values()].map((entity) => this.#toEntity(entity));
  }

  async getEntity(entityId: string): Promise<Entity> {
    return this.#toEntity(this.#findEntity(entityId));
  }

  async listFaults(entityId: string): Promise<Fault[]> {
    const entity = this.#availableEntity(entityId);
    return structuredClone(entity.faults);
  }

  async getFault(entityId: string, faultId: string): Promise<Fault> {
    const entity = this.#availableEntity(entityId);
    const fault = entity.faults.find((candidate) => candidate.id === faultId);
    if (!fault) {
      throw new BackendError("not_found", `Fault '${faultId}' was not found`);
    }
    return structuredClone(fault);
  }

  async deleteFault(entityId: string, faultId: string): Promise<void> {
    const entity = this.#availableEntity(entityId);
    const index = entity.faults.findIndex((candidate) => candidate.id === faultId);
    if (index < 0) {
      throw new BackendError("not_found", `Fault '${faultId}' was not found`);
    }
    entity.faults.splice(index, 1);
    this.#revision += 1;
  }

  async listDataResources(entityId: string): Promise<DataResource[]> {
    const entity = this.#availableEntity(entityId);
    return structuredClone(entity.data);
  }

  async getDataResource(entityId: string, resourceId: string): Promise<DataResource> {
    const entity = this.#availableEntity(entityId);
    return structuredClone(this.#findDataResource(entity, resourceId));
  }

  async writeDataResource(
    entityId: string,
    resourceId: string,
    value: unknown,
  ): Promise<DataResource> {
    const entity = this.#availableEntity(entityId);
    const resource = this.#findDataResource(entity, resourceId);
    if (!resource.writable) {
      throw new BackendError("conflict", `Data resource '${resourceId}' is read-only`);
    }
    if (this.#valueKind(resource.value) !== this.#valueKind(value)) {
      throw new BackendError(
        "invalid_argument",
        `Data resource '${resourceId}' requires a ${this.#valueKind(resource.value)} value`,
      );
    }
    resource.value = structuredClone(value);
    this.#revision += 1;
    return structuredClone(resource);
  }

  async listOperations(entityId: string): Promise<OperationDefinition[]> {
    const entity = this.#availableEntity(entityId);
    return entity.operations.map(({ id, name }) => ({ id, name }));
  }

  async startOperation(entityId: string, operationId: string): Promise<Execution> {
    const entity = this.#availableEntity(entityId);
    const operation = this.#findOperation(entity, operationId);
    if (entity.behavior === "timeout") {
      throw new BackendError("timeout", `Operation '${operationId}' timed out`);
    }
    const startedAt = this.#clock.now();
    const execution: Execution = {
      id: this.#ids.next("exec"),
      entityId,
      operationId,
      state: "running",
      startedAt: startedAt.toISOString(),
    };
    this.#executions.set(execution.id, {
      execution,
      completeAt: startedAt.getTime() + operation.durationMs,
      ...(operation.result === undefined
        ? {}
        : { result: structuredClone(operation.result) }),
    });
    this.#revision += 1;
    return structuredClone(execution);
  }

  async getExecution(
    entityId: string,
    operationId: string,
    executionId: string,
  ): Promise<Execution> {
    this.#availableEntity(entityId);
    const stored = this.#executions.get(executionId);
    if (
      !stored ||
      stored.execution.entityId !== entityId ||
      stored.execution.operationId !== operationId
    ) {
      throw new BackendError("not_found", `Execution '${executionId}' was not found`);
    }
    this.#refreshExecution(stored);
    return structuredClone(stored.execution);
  }

  snapshot(): SimulatorSnapshot {
    for (const stored of this.#executions.values()) {
      this.#refreshExecution(stored);
    }
    return {
      scenarioName: this.#initialScenario.name,
      revision: this.#revision,
      currentTime: this.#clock.now().toISOString(),
      entities: structuredClone([...this.#entities.values()]),
      executions: structuredClone(
        [...this.#executions.values()].map((stored) => stored.execution),
      ),
    };
  }

  reset(): SimulatorSnapshot {
    this.#restoreEntities();
    this.#executions.clear();
    this.#revision += 1;
    return this.snapshot();
  }

  setBehavior(
    entityId: string,
    behavior: ScenarioEntity["behavior"],
  ): SimulatorSnapshot {
    this.#findEntity(entityId).behavior = behavior;
    this.#revision += 1;
    return this.snapshot();
  }

  injectFault(entityId: string, fault: FaultInjection): SimulatorSnapshot {
    const entity = this.#findEntity(entityId);
    entity.faults.push({
      id: this.#ids.next("fault"),
      code: fault.code,
      name: fault.name,
      severity: fault.severity,
      status: fault.status,
    });
    this.#revision += 1;
    return this.snapshot();
  }

  removeFault(entityId: string, faultId: string): SimulatorSnapshot {
    const entity = this.#findEntity(entityId);
    const index = entity.faults.findIndex((fault) => fault.id === faultId);
    if (index < 0) {
      throw new BackendError("not_found", `Fault '${faultId}' was not found`);
    }
    entity.faults.splice(index, 1);
    this.#revision += 1;
    return this.snapshot();
  }

  overrideData(entityId: string, resourceId: string, value: unknown): SimulatorSnapshot {
    const entity = this.#findEntity(entityId);
    const resource = this.#findDataResource(entity, resourceId);
    if (this.#valueKind(resource.value) !== this.#valueKind(value)) {
      throw new BackendError(
        "invalid_argument",
        `Data resource '${resourceId}' requires a ${this.#valueKind(resource.value)} value`,
      );
    }
    resource.value = structuredClone(value);
    this.#revision += 1;
    return this.snapshot();
  }

  #findEntity(entityId: string): ScenarioEntity {
    const entity = this.#entities.get(entityId);
    if (!entity) {
      throw new BackendError("not_found", `Component '${entityId}' was not found`);
    }
    return entity;
  }

  #availableEntity(entityId: string): ScenarioEntity {
    const entity = this.#findEntity(entityId);
    if (entity.behavior === "offline") {
      throw new BackendError("offline", `Component '${entityId}' is offline`);
    }
    return entity;
  }

  #findDataResource(entity: ScenarioEntity, resourceId: string): DataResource {
    const resource = entity.data.find((candidate) => candidate.id === resourceId);
    if (!resource) {
      throw new BackendError("not_found", `Data resource '${resourceId}' was not found`);
    }
    return resource;
  }

  #findOperation(entity: ScenarioEntity, operationId: string): ScenarioOperation {
    const operation = entity.operations.find((candidate) => candidate.id === operationId);
    if (!operation) {
      throw new BackendError("not_found", `Operation '${operationId}' was not found`);
    }
    return operation;
  }

  #toEntity(entity: ScenarioEntity): Entity {
    return {
      id: entity.id,
      type: entity.type,
      name: entity.name,
      availability: entity.behavior === "offline" ? "offline" : "online",
      capabilities: ["faults", "data", "operations"],
    };
  }

  #restoreEntities(): void {
    this.#entities.clear();
    for (const entity of structuredClone(this.#initialScenario.entities)) {
      this.#entities.set(entity.id, entity);
    }
  }

  #refreshExecution(stored: StoredExecution): void {
    if (stored.execution.state !== "running" || this.#clock.now().getTime() < stored.completeAt) {
      return;
    }
    stored.execution.state = "succeeded";
    stored.execution.completedAt = this.#clock.now().toISOString();
    if (stored.result !== undefined) {
      stored.execution.result = structuredClone(stored.result);
    }
    this.#revision += 1;
  }

  #valueKind(value: unknown): string {
    if (value === null) {
      return "null";
    }
    if (Array.isArray(value)) {
      return "array";
    }
    return typeof value;
  }
}

