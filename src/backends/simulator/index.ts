import {
  BackendError,
  type DiagnosticBackend,
} from "../../core/backend.ts";
import type { Clock, IdGenerator } from "../../core/runtime.ts";
import type {
  DataQuality,
  DataResource,
  Entity,
  Execution,
  Fault,
  OperationDefinition,
} from "../../core/types.ts";
import type {
  DataHistory,
  DataSample,
  FaultInjection,
  SimulatorControl,
  SimulatorEvent,
  SimulatorSnapshot,
  SimulatorSnapshotEntity,
  SimulatorSubscription,
  SubscriptionBatch,
  SubscriptionFilter,
} from "./control.ts";
import type {
  Scenario,
  ScenarioDataResource,
  ScenarioEntity,
  ScenarioFaultRule,
  ScenarioOperation,
  SignalSimulation,
} from "./scenario-loader.ts";

const SAMPLE_INTERVAL_MS = 500;
const HISTORY_LIMIT = 240;
const EVENT_JOURNAL_LIMIT = 2_000;
const MAX_ACTIVE_SUBSCRIPTIONS = 128;
const SUBSCRIPTION_TTL_MS = 30 * 60 * 1_000;

interface StoredExecution {
  execution: Execution;
  completeAt: number;
  result?: unknown;
}

interface RuntimeDataResource extends DataResource {
  simulation?: SignalSimulation;
}

interface RuntimeEntity extends Omit<ScenarioEntity, "data"> {
  data: RuntimeDataResource[];
}

interface StoredSubscription {
  subscription: SimulatorSubscription;
  lastAccessAt: number;
}

export class SimulatorBackend implements DiagnosticBackend, SimulatorControl {
  readonly #initialScenario: Scenario;
  readonly #entities = new Map<string, RuntimeEntity>();
  readonly #executions = new Map<string, StoredExecution>();
  readonly #history = new Map<string, DataSample[]>();
  readonly #signalBases = new Map<string, number>();
  readonly #signalOrigins = new Map<string, number>();
  readonly #eventJournal: SimulatorEvent[] = [];
  readonly #subscriptions = new Map<string, StoredSubscription>();
  readonly #clock: Clock;
  readonly #ids: IdGenerator;
  #revision = 0;
  #sampleSequence = 0;
  #eventSequence = 0;
  #lastSampleAt = 0;

  constructor(scenario: Scenario, clock: Clock, ids: IdGenerator) {
    this.#initialScenario = structuredClone(scenario);
    this.#clock = clock;
    this.#ids = ids;
    const now = this.#clock.now().getTime();
    this.#lastSampleAt = now;
    this.#restoreEntities(false);
  }

  async listEntities(): Promise<Entity[]> {
    this.#advanceSimulation();
    return [...this.#entities.values()].map((entity) => this.#toEntity(entity));
  }

  async getEntity(entityId: string): Promise<Entity> {
    this.#advanceSimulation();
    return this.#toEntity(this.#findEntity(entityId));
  }

  async listFaults(entityId: string): Promise<Fault[]> {
    this.#advanceSimulation();
    const entity = this.#availableEntity(entityId);
    return structuredClone(entity.faults);
  }

  async getFault(entityId: string, faultId: string): Promise<Fault> {
    this.#advanceSimulation();
    const entity = this.#availableEntity(entityId);
    const fault = entity.faults.find((candidate) => candidate.id === faultId);
    if (!fault) {
      throw new BackendError("not_found", `Fault '${faultId}' was not found`);
    }
    return structuredClone(fault);
  }

  async deleteFault(entityId: string, faultId: string): Promise<void> {
    this.#advanceSimulation();
    const entity = this.#availableEntity(entityId);
    const index = entity.faults.findIndex((candidate) => candidate.id === faultId);
    if (index < 0) {
      throw new BackendError("not_found", `Fault '${faultId}' was not found`);
    }
    const [fault] = entity.faults.splice(index, 1);
    if (fault) {
      this.#recordFaultEvent("fault.cleared", entity.id, fault, this.#clock.now());
    }
    this.#revision += 1;
  }

  async listDataResources(entityId: string): Promise<DataResource[]> {
    this.#advanceSimulation();
    const entity = this.#availableEntity(entityId);
    return entity.data.map((resource) => this.#toDataResource(resource));
  }

  async getDataResource(entityId: string, resourceId: string): Promise<DataResource> {
    this.#advanceSimulation();
    const entity = this.#availableEntity(entityId);
    return this.#toDataResource(this.#findDataResource(entity, resourceId));
  }

  async writeDataResource(
    entityId: string,
    resourceId: string,
    value: unknown,
  ): Promise<DataResource> {
    this.#advanceSimulation();
    const entity = this.#availableEntity(entityId);
    const resource = this.#findDataResource(entity, resourceId);
    if (!resource.writable) {
      throw new BackendError("conflict", `Data resource '${resourceId}' is read-only`);
    }
    this.#setResourceValue(entity, resource, value, this.#clock.now());
    return this.#toDataResource(resource);
  }

  async listOperations(entityId: string): Promise<OperationDefinition[]> {
    this.#advanceSimulation();
    const entity = this.#availableEntity(entityId);
    return entity.operations.map(({ id, name }) => ({ id, name }));
  }

  async startOperation(entityId: string, operationId: string): Promise<Execution> {
    this.#advanceSimulation();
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
    this.#advanceSimulation();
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
    this.#advanceSimulation();
    for (const stored of this.#executions.values()) {
      this.#refreshExecution(stored);
    }
    return {
      scenarioName: this.#initialScenario.name,
      revision: this.#revision,
      currentTime: this.#clock.now().toISOString(),
      entities: [...this.#entities.values()].map((entity) =>
        this.#toSnapshotEntity(entity),
      ),
      executions: structuredClone(
        [...this.#executions.values()].map((stored) => stored.execution),
      ),
    };
  }

  reset(): SimulatorSnapshot {
    this.#advanceSimulation();
    this.#executions.clear();
    const now = this.#clock.now().getTime();
    this.#lastSampleAt = now;
    this.#restoreEntities(true);
    this.#revision += 1;
    return this.snapshot();
  }

  setBehavior(
    entityId: string,
    behavior: ScenarioEntity["behavior"],
  ): SimulatorSnapshot {
    this.#advanceSimulation();
    const entity = this.#findEntity(entityId);
    entity.behavior = behavior;
    const now = this.#clock.now();
    for (const resource of entity.data) {
      this.#recordSample(entity, resource, now);
    }
    this.#revision += 1;
    return this.snapshot();
  }

  injectFault(entityId: string, fault: FaultInjection): SimulatorSnapshot {
    this.#advanceSimulation();
    const entity = this.#findEntity(entityId);
    const storedFault: Fault = {
      id: this.#ids.next("fault"),
      code: fault.code,
      name: fault.name,
      severity: fault.severity,
      status: fault.status,
    };
    entity.faults.push(storedFault);
    this.#recordFaultEvent("fault.activated", entity.id, storedFault, this.#clock.now());
    this.#revision += 1;
    return this.snapshot();
  }

  removeFault(entityId: string, faultId: string): SimulatorSnapshot {
    this.#advanceSimulation();
    const entity = this.#findEntity(entityId);
    const index = entity.faults.findIndex((fault) => fault.id === faultId);
    if (index < 0) {
      throw new BackendError("not_found", `Fault '${faultId}' was not found`);
    }
    const [fault] = entity.faults.splice(index, 1);
    if (fault) {
      this.#recordFaultEvent("fault.cleared", entity.id, fault, this.#clock.now());
    }
    this.#revision += 1;
    return this.snapshot();
  }

  overrideData(entityId: string, resourceId: string, value: unknown): SimulatorSnapshot {
    this.#advanceSimulation();
    const entity = this.#findEntity(entityId);
    const resource = this.#findDataResource(entity, resourceId);
    this.#setResourceValue(entity, resource, value, this.#clock.now());
    return this.snapshot();
  }

  history(entityId: string, resourceId: string, limit = HISTORY_LIMIT): DataHistory {
    this.#advanceSimulation();
    const entity = this.#findEntity(entityId);
    this.#findDataResource(entity, resourceId);
    const normalizedLimit = Math.max(1, Math.min(HISTORY_LIMIT, Math.trunc(limit)));
    const items = this.#history.get(this.#resourceKey(entityId, resourceId)) ?? [];
    return {
      componentId: entityId,
      resourceId,
      items: structuredClone(items.slice(-normalizedLimit)),
    };
  }

  createSubscription(filter: SubscriptionFilter): SimulatorSubscription {
    this.#advanceSimulation();
    this.#validateFilter(filter);
    const now = this.#clock.now();
    this.#pruneSubscriptions(now.getTime());
    if (this.#subscriptions.size >= MAX_ACTIVE_SUBSCRIPTIONS) {
      throw new BackendError(
        "conflict",
        `Simulator supports at most ${MAX_ACTIVE_SUBSCRIPTIONS} active subscriptions`,
      );
    }
    const subscription: SimulatorSubscription = {
      id: this.#ids.next("sub"),
      createdAt: now.toISOString(),
      cursor: this.#eventSequence,
      filter: structuredClone(filter),
    };
    this.#subscriptions.set(subscription.id, {
      subscription,
      lastAccessAt: now.getTime(),
    });
    return structuredClone(subscription);
  }

  readSubscription(
    subscriptionId: string,
    afterSequence?: number,
    limit = 100,
  ): SubscriptionBatch {
    this.#advanceSimulation();
    const now = this.#clock.now();
    this.#pruneSubscriptions(now.getTime());
    const stored = this.#subscriptions.get(subscriptionId);
    if (!stored) {
      throw new BackendError(
        "not_found",
        `Subscription '${subscriptionId}' was not found`,
      );
    }
    const subscription = stored.subscription;
    const after = afterSequence ?? subscription.cursor;
    const normalizedLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
    const matching = this.#eventJournal.filter(
      (event) => event.sequence > after && this.#matchesFilter(event, subscription.filter),
    );
    const events = matching.slice(0, normalizedLimit);
    const cursor =
      matching.length > normalizedLimit
        ? (events.at(-1)?.sequence ?? after)
        : this.#eventSequence;
    subscription.cursor = Math.max(subscription.cursor, cursor);
    stored.lastAccessAt = now.getTime();
    return {
      subscriptionId,
      cursor,
      revision: this.#revision,
      currentTime: now.toISOString(),
      events: structuredClone(events),
    };
  }

  deleteSubscription(subscriptionId: string): void {
    if (!this.#subscriptions.delete(subscriptionId)) {
      throw new BackendError(
        "not_found",
        `Subscription '${subscriptionId}' was not found`,
      );
    }
  }

  #pruneSubscriptions(now: number): void {
    for (const [id, stored] of this.#subscriptions) {
      if (now - stored.lastAccessAt > SUBSCRIPTION_TTL_MS) {
        this.#subscriptions.delete(id);
      }
    }
  }

  #advanceSimulation(): void {
    const nowMs = this.#clock.now().getTime();
    if (nowMs < this.#lastSampleAt) {
      this.#lastSampleAt = nowMs;
      for (const key of this.#signalOrigins.keys()) {
        this.#signalOrigins.set(key, nowMs);
      }
      return;
    }
    const pendingSteps = Math.floor((nowMs - this.#lastSampleAt) / SAMPLE_INTERVAL_MS);
    if (pendingSteps > HISTORY_LIMIT) {
      this.#lastSampleAt += (pendingSteps - HISTORY_LIMIT) * SAMPLE_INTERVAL_MS;
    }
    while (this.#lastSampleAt + SAMPLE_INTERVAL_MS <= nowMs) {
      this.#lastSampleAt += SAMPLE_INTERVAL_MS;
      const sampleTime = new Date(this.#lastSampleAt);
      let faultChanged = false;
      for (const entity of this.#entities.values()) {
        for (const resource of entity.data) {
          if (resource.simulation && typeof resource.value === "number") {
            resource.value = this.#nextSignalValue(
              entity.id,
              resource,
              this.#lastSampleAt,
            );
          }
          this.#recordSample(entity, resource, sampleTime);
        }
        faultChanged = this.#evaluateFaultRules(entity, sampleTime) || faultChanged;
      }
      this.#revision += faultChanged ? 2 : 1;
    }
  }

  #nextSignalValue(
    entityId: string,
    resource: RuntimeDataResource,
    sampleTimeMs: number,
  ): number {
    const simulation = resource.simulation;
    if (!simulation || typeof resource.value !== "number") {
      return Number(resource.value);
    }
    let value: number;
    const key = this.#resourceKey(entityId, resource.id);
    const base = this.#signalBases.get(key);
    const elapsedMs = sampleTimeMs - (this.#signalOrigins.get(key) ?? sampleTimeMs);
    if (simulation.kind === "linear") {
      value =
        (base ?? resource.value) + simulation.ratePerSecond * (elapsedMs / 1_000);
    } else {
      value =
        (base ?? resource.value) +
        simulation.amplitude *
          Math.sin(
            (2 * Math.PI * elapsedMs) / simulation.periodMs +
              (simulation.phaseRadians ?? 0),
          );
    }
    if (simulation.min !== undefined) {
      value = Math.max(simulation.min, value);
    }
    if (simulation.max !== undefined) {
      value = Math.min(simulation.max, value);
    }
    return Math.round(value * 10_000) / 10_000;
  }

  #recordSample(
    entity: RuntimeEntity,
    resource: RuntimeDataResource,
    timestamp: Date,
    emitEvent = true,
  ): DataSample {
    const sample: DataSample = {
      sequence: ++this.#sampleSequence,
      timestamp: timestamp.toISOString(),
      value: structuredClone(resource.value),
      quality: this.#qualityFor(entity),
    };
    resource.timestamp = sample.timestamp;
    resource.quality = sample.quality;
    resource.sequence = sample.sequence;
    const key = this.#resourceKey(entity.id, resource.id);
    const history = this.#history.get(key) ?? [];
    history.push(structuredClone(sample));
    if (history.length > HISTORY_LIMIT) {
      history.splice(0, history.length - HISTORY_LIMIT);
    }
    this.#history.set(key, history);
    if (emitEvent) {
      this.#appendEvent({
        sequence: ++this.#eventSequence,
        timestamp: sample.timestamp,
        type: "data.sample",
        componentId: entity.id,
        resourceId: resource.id,
        sample,
      });
    }
    return sample;
  }

  #appendEvent(event: SimulatorEvent): void {
    this.#eventJournal.push(structuredClone(event));
    if (this.#eventJournal.length > EVENT_JOURNAL_LIMIT) {
      this.#eventJournal.splice(0, this.#eventJournal.length - EVENT_JOURNAL_LIMIT);
    }
  }

  #recordFaultEvent(
    type: "fault.activated" | "fault.cleared",
    componentId: string,
    fault: Fault,
    timestamp: Date,
    resourceId?: string,
  ): void {
    this.#appendEvent({
      sequence: ++this.#eventSequence,
      timestamp: timestamp.toISOString(),
      type,
      componentId,
      fault: structuredClone(fault),
      ...(resourceId === undefined ? {} : { resourceId }),
    });
  }

  #evaluateFaultRules(entity: RuntimeEntity, timestamp: Date): boolean {
    let changed = false;
    for (const rule of entity.faultRules) {
      const resource = this.#findDataResource(entity, rule.resourceId);
      const active = this.#ruleMatches(rule, resource.value);
      const index = entity.faults.findIndex((fault) => fault.id === rule.fault.id);
      if (active && index < 0) {
        entity.faults.push(structuredClone(rule.fault));
        this.#recordFaultEvent(
          "fault.activated",
          entity.id,
          rule.fault,
          timestamp,
          rule.resourceId,
        );
        changed = true;
      } else if (!active && index >= 0) {
        const [fault] = entity.faults.splice(index, 1);
        if (fault) {
          this.#recordFaultEvent(
            "fault.cleared",
            entity.id,
            fault,
            timestamp,
            rule.resourceId,
          );
        }
        changed = true;
      }
    }
    return changed;
  }

  #ruleMatches(rule: ScenarioFaultRule, value: unknown): boolean {
    if (typeof value !== "number") {
      return false;
    }
    switch (rule.operator) {
      case "gt":
        return value > rule.threshold;
      case "gte":
        return value >= rule.threshold;
      case "lt":
        return value < rule.threshold;
      case "lte":
        return value <= rule.threshold;
    }
  }

  #setResourceValue(
    entity: RuntimeEntity,
    resource: RuntimeDataResource,
    value: unknown,
    timestamp: Date,
  ): void {
    if (this.#valueKind(resource.value) !== this.#valueKind(value)) {
      throw new BackendError(
        "invalid_argument",
        `Data resource '${resource.id}' requires a ${this.#valueKind(resource.value)} value`,
      );
    }
    resource.value = structuredClone(value);
    if (resource.simulation && typeof value === "number") {
      const key = this.#resourceKey(entity.id, resource.id);
      this.#signalBases.set(key, value);
      this.#signalOrigins.set(key, timestamp.getTime());
    }
    this.#recordSample(entity, resource, timestamp);
    const faultChanged = this.#evaluateFaultRules(entity, timestamp);
    this.#revision += faultChanged ? 2 : 1;
  }

  #validateFilter(filter: SubscriptionFilter): void {
    for (const componentId of filter.componentIds ?? []) {
      if (!this.#entities.has(componentId)) {
        throw new BackendError(
          "invalid_argument",
          `Subscription references unknown component '${componentId}'`,
        );
      }
    }
    if (filter.resourceIds) {
      const known = new Set(
        [...this.#entities.values()].flatMap((entity) =>
          entity.data.map((resource) => resource.id),
        ),
      );
      for (const resourceId of filter.resourceIds) {
        if (!known.has(resourceId)) {
          throw new BackendError(
            "invalid_argument",
            `Subscription references unknown data resource '${resourceId}'`,
          );
        }
      }
    }
  }

  #matchesFilter(event: SimulatorEvent, filter: SubscriptionFilter): boolean {
    if (filter.componentIds && !filter.componentIds.includes(event.componentId)) {
      return false;
    }
    if (
      filter.resourceIds &&
      (!event.resourceId || !filter.resourceIds.includes(event.resourceId))
    ) {
      return false;
    }
    return !filter.eventTypes || filter.eventTypes.includes(event.type);
  }

  #findEntity(entityId: string): RuntimeEntity {
    const entity = this.#entities.get(entityId);
    if (!entity) {
      throw new BackendError("not_found", `Component '${entityId}' was not found`);
    }
    return entity;
  }

  #availableEntity(entityId: string): RuntimeEntity {
    const entity = this.#findEntity(entityId);
    if (entity.behavior === "offline") {
      throw new BackendError("offline", `Component '${entityId}' is offline`);
    }
    return entity;
  }

  #findDataResource(
    entity: RuntimeEntity,
    resourceId: string,
  ): RuntimeDataResource {
    const resource = entity.data.find((candidate) => candidate.id === resourceId);
    if (!resource) {
      throw new BackendError("not_found", `Data resource '${resourceId}' was not found`);
    }
    return resource;
  }

  #findOperation(entity: RuntimeEntity, operationId: string): ScenarioOperation {
    const operation = entity.operations.find((candidate) => candidate.id === operationId);
    if (!operation) {
      throw new BackendError("not_found", `Operation '${operationId}' was not found`);
    }
    return operation;
  }

  #toEntity(entity: RuntimeEntity): Entity {
    return {
      id: entity.id,
      type: entity.type,
      name: entity.name,
      availability: entity.behavior === "offline" ? "offline" : "online",
      capabilities: ["faults", "data", "operations"],
    };
  }

  #toDataResource(resource: RuntimeDataResource): DataResource {
    const { simulation: _simulation, ...publicResource } = resource;
    return structuredClone(publicResource);
  }

  #toSnapshotEntity(entity: RuntimeEntity): SimulatorSnapshotEntity {
    return {
      id: entity.id,
      type: entity.type,
      name: entity.name,
      behavior: entity.behavior,
      faults: structuredClone(entity.faults),
      data: entity.data.map((resource) => this.#toDataResource(resource)),
      operations: structuredClone(entity.operations),
    };
  }

  #restoreEntities(emitEvents: boolean): void {
    this.#entities.clear();
    this.#history.clear();
    this.#signalBases.clear();
    this.#signalOrigins.clear();
    const now = this.#clock.now();
    for (const scenarioEntity of structuredClone(this.#initialScenario.entities)) {
      const entity: RuntimeEntity = {
        ...scenarioEntity,
        data: scenarioEntity.data.map((resource) =>
          this.#toRuntimeDataResource(resource, now),
        ),
      };
      this.#entities.set(entity.id, entity);
      for (const resource of entity.data) {
        if (typeof resource.value === "number") {
          const key = this.#resourceKey(entity.id, resource.id);
          this.#signalBases.set(key, resource.value);
          this.#signalOrigins.set(key, now.getTime());
        }
        this.#recordSample(entity, resource, now, emitEvents);
      }
      this.#evaluateFaultRules(entity, now);
    }
  }

  #toRuntimeDataResource(
    resource: ScenarioDataResource,
    timestamp: Date,
  ): RuntimeDataResource {
    return {
      id: resource.id,
      name: resource.name,
      value: structuredClone(resource.value),
      ...(resource.unit === undefined ? {} : { unit: resource.unit }),
      writable: resource.writable,
      timestamp: timestamp.toISOString(),
      quality: "good",
      sequence: 0,
      ...(resource.simulation === undefined
        ? {}
        : { simulation: structuredClone(resource.simulation) }),
    };
  }

  #qualityFor(entity: RuntimeEntity): DataQuality {
    if (entity.behavior === "offline") {
      return "bad";
    }
    return entity.behavior === "timeout" ? "uncertain" : "good";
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

  #resourceKey(entityId: string, resourceId: string): string {
    return `${entityId}/${resourceId}`;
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
