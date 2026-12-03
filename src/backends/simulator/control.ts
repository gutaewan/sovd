import type {
  DataQuality,
  DataResource,
  Execution,
  Fault,
} from "../../core/types.ts";
import type {
  ScenarioBehavior,
  ScenarioEntity,
  ScenarioOperation,
} from "./scenario-loader.ts";

export interface SimulatorSnapshotEntity
  extends Omit<
    ScenarioEntity,
    "faults" | "data" | "faultRules" | "operations"
  > {
  faults: Fault[];
  data: DataResource[];
  operations: ScenarioOperation[];
}

export interface SimulatorSnapshot {
  scenarioName: string;
  revision: number;
  currentTime: string;
  entities: SimulatorSnapshotEntity[];
  executions: Execution[];
}

export interface FaultInjection {
  code: string;
  name: string;
  severity: Fault["severity"];
  status: Fault["status"];
}

export interface DataSample {
  sequence: number;
  timestamp: string;
  value: unknown;
  quality: DataQuality;
}

export interface DataHistory {
  componentId: string;
  resourceId: string;
  items: DataSample[];
}

export type SimulatorEventType =
  | "data.sample"
  | "fault.activated"
  | "fault.cleared";

export interface SimulatorEvent {
  sequence: number;
  timestamp: string;
  type: SimulatorEventType;
  componentId: string;
  resourceId?: string;
  sample?: DataSample;
  fault?: Fault;
}

export interface SubscriptionFilter {
  componentIds?: string[];
  resourceIds?: string[];
  eventTypes?: SimulatorEventType[];
}

export interface SimulatorSubscription {
  id: string;
  createdAt: string;
  cursor: number;
  filter: SubscriptionFilter;
}

export interface SubscriptionBatch {
  subscriptionId: string;
  cursor: number;
  events: SimulatorEvent[];
}

export interface SimulatorControl {
  snapshot(): SimulatorSnapshot;
  reset(): SimulatorSnapshot;
  setBehavior(entityId: string, behavior: ScenarioBehavior): SimulatorSnapshot;
  injectFault(entityId: string, fault: FaultInjection): SimulatorSnapshot;
  removeFault(entityId: string, faultId: string): SimulatorSnapshot;
  overrideData(entityId: string, resourceId: string, value: unknown): SimulatorSnapshot;
  history(entityId: string, resourceId: string, limit?: number): DataHistory;
  createSubscription(filter: SubscriptionFilter): SimulatorSubscription;
  readSubscription(
    subscriptionId: string,
    afterSequence?: number,
    limit?: number,
  ): SubscriptionBatch;
  deleteSubscription(subscriptionId: string): void;
}

