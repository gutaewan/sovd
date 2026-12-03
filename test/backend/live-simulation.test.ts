import assert from "node:assert/strict";
import { test } from "node:test";
import { SimulatorBackend } from "../../src/backends/simulator/index.ts";
import {
  loadScenario,
  parseScenario,
} from "../../src/backends/simulator/scenario-loader.ts";
import { BackendError } from "../../src/core/backend.ts";
import { FakeClock, pathFromRoot, SequenceIdGenerator } from "../helpers.ts";

async function createBackend(): Promise<{
  backend: SimulatorBackend;
  clock: FakeClock;
}> {
  const clock = new FakeClock();
  const scenario = await loadScenario(pathFromRoot("scenarios/demo.yaml"));
  return {
    backend: new SimulatorBackend(scenario, clock, new SequenceIdGenerator()),
    clock,
  };
}

test("live signals expose metadata, history, subscriptions and causal faults", async () => {
  const { backend, clock } = await createBackend();
  const initial = await backend.getDataResource("battery-ecu", "state-of-charge");
  assert.equal(initial.value, 78);
  assert.equal(initial.timestamp, "2026-12-03T00:00:00.000Z");
  assert.equal(initial.quality, "good");
  assert.ok(initial.sequence > 0);

  const subscription = backend.createSubscription({
    componentIds: ["battery-ecu"],
    resourceIds: ["cell-voltage-delta"],
  });
  clock.advance(2_000);
  const active = backend.snapshot();
  const battery = active.entities.find((entity) => entity.id === "battery-ecu");
  assert.ok(battery);
  assert.equal(
    battery.data.find((resource) => resource.id === "state-of-charge")?.value,
    77.8,
  );
  assert.equal(
    battery.data.find((resource) => resource.id === "pack-voltage")?.value,
    357.6,
  );
  assert.equal(
    battery.data.find((resource) => resource.id === "cell-voltage-delta")?.value,
    0.14,
  );
  assert.equal(
    battery.faults.some((fault) => fault.id === "auto-cell-voltage-imbalance"),
    true,
  );

  const history = backend.history("battery-ecu", "state-of-charge");
  assert.equal(history.componentId, "battery-ecu");
  assert.equal(history.items.length, 5);
  assert.deepEqual(
    history.items.map((sample) => sample.value),
    [78, 77.95, 77.9, 77.85, 77.8],
  );
  assert.equal(
    history.items.every(
      (sample, index, items) => index === 0 || sample.sequence > items[index - 1]!.sequence,
    ),
    true,
  );

  const activated = backend.readSubscription(subscription.id, subscription.cursor);
  assert.equal(
    activated.events.some(
      (event) => event.type === "fault.activated" && event.fault?.code === "P0C01",
    ),
    true,
  );
  assert.equal(
    activated.events.some(
      (event) =>
        event.type === "data.sample" && event.resourceId === "cell-voltage-delta",
    ),
    true,
  );
  assert.equal(activated.revision, active.revision);
  assert.equal(activated.currentTime, "2026-12-03T00:00:02.000Z");
  assert.deepEqual(backend.readSubscription(subscription.id).events, []);

  clock.advance(1_500);
  const clearedBatch = backend.readSubscription(subscription.id);
  const cleared = backend.snapshot().entities.find(
    (entity) => entity.id === "battery-ecu",
  );
  assert.ok(cleared);
  assert.equal(
    cleared.faults.some((fault) => fault.id === "auto-cell-voltage-imbalance"),
    false,
  );
  assert.equal(
    clearedBatch.events.some(
      (event) => event.type === "fault.cleared" && event.fault?.code === "P0C01",
    ),
    true,
  );
});

test("subscription limits, expiry, cursors and invalid filters are deterministic", async () => {
  const { backend, clock } = await createBackend();
  assert.throws(
    () => backend.createSubscription({ componentIds: ["missing"] }),
    (error: unknown) =>
      error instanceof BackendError && error.code === "invalid_argument",
  );
  assert.throws(
    () => backend.createSubscription({ resourceIds: ["missing"] }),
    (error: unknown) =>
      error instanceof BackendError && error.code === "invalid_argument",
  );

  const subscriptions = Array.from({ length: 128 }, () =>
    backend.createSubscription({ eventTypes: ["data.sample"] }),
  );
  assert.equal(subscriptions.length, 128);
  assert.throws(
    () => backend.createSubscription({}),
    (error: unknown) => error instanceof BackendError && error.code === "conflict",
  );

  const first = subscriptions[0]!;
  clock.advance(500);
  const batch = backend.readSubscription(first.id);
  assert.ok(batch.events.length > 0);
  const replay = backend.readSubscription(first.id, first.cursor);
  assert.ok(replay.events.length > 0);
  assert.deepEqual(backend.readSubscription(first.id).events, []);

  clock.advance(30 * 60 * 1_000 + 1);
  assert.doesNotThrow(() => backend.createSubscription({}));
});

test("live history remains bounded after a long lazy catch-up", async () => {
  const { backend, clock } = await createBackend();
  clock.advance(200_000);
  const history = backend.history("battery-ecu", "state-of-charge", 500);
  assert.equal(history.items.length, 240);
  assert.equal(history.items.at(-1)?.timestamp, "2026-12-03T00:03:20.000Z");
  assert.equal(history.items.at(-1)?.value, 58);
});

test("component behavior controls sample quality", async () => {
  const { backend } = await createBackend();
  const offline = backend.setBehavior("battery-ecu", "offline");
  assert.equal(
    offline.entities
      .find((entity) => entity.id === "battery-ecu")
      ?.data.every((resource) => resource.quality === "bad"),
    true,
  );
  const timeout = backend.setBehavior("battery-ecu", "timeout");
  assert.equal(
    timeout.entities
      .find((entity) => entity.id === "battery-ecu")
      ?.data.every((resource) => resource.quality === "uncertain"),
    true,
  );
});

test("scenario validation rejects invalid signal and fault rule definitions", () => {
  const nonNumericSignal: unknown = {
    name: "invalid",
    entities: [
      {
        id: "component",
        type: "component",
        name: "Component",
        behavior: "online",
        faults: [],
        data: [
          {
            id: "mode",
            name: "Mode",
            value: "normal",
            writable: false,
            simulation: { kind: "linear", ratePerSecond: 1 },
          },
        ],
        faultRules: [],
        operations: [],
      },
    ],
  };
  assert.throws(
    () => parseScenario(nonNumericSignal),
    /value must be a finite number when simulation is present/,
  );

  const invalidBounds: unknown = {
    name: "invalid",
    entities: [
      {
        id: "component",
        type: "component",
        name: "Component",
        behavior: "online",
        faults: [],
        data: [
          {
            id: "signal",
            name: "Signal",
            value: 1,
            writable: false,
            simulation: {
              kind: "linear",
              ratePerSecond: 1,
              min: 2,
              max: 1,
            },
          },
        ],
        faultRules: [],
        operations: [],
      },
    ],
  };
  assert.throws(
    () => parseScenario(invalidBounds),
    /min must be less than or equal to max/,
  );
});
