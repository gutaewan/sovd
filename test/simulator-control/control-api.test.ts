import assert from "node:assert/strict";
import { test } from "node:test";
import { SimulatorBackend } from "../../src/backends/simulator/index.ts";
import { loadScenario } from "../../src/backends/simulator/scenario-loader.ts";
import { buildServer } from "../../src/server.ts";
import {
  authHeaders,
  FakeClock,
  pathFromRoot,
  SequenceIdGenerator,
  testConfig,
} from "../helpers.ts";

test("control API changes the same state exposed by diagnostic routes", async () => {
  const clock = new FakeClock();
  const app = await buildServer({
    config: testConfig(),
    clock,
    ids: new SequenceIdGenerator(),
    logger: false,
  });

  try {
    const initial = await app.inject({
      method: "GET",
      url: "/simulator/api/state",
      headers: authHeaders,
    });
    assert.equal(initial.statusCode, 200);
    assert.equal(initial.json<{ revision: number }>().revision, 0);

    const offline = await app.inject({
      method: "PUT",
      url: "/simulator/api/components/battery-ecu/behavior",
      headers: authHeaders,
      payload: { behavior: "offline" },
    });
    assert.equal(offline.statusCode, 200);

    const unavailable = await app.inject({
      method: "GET",
      url: "/components/battery-ecu/faults",
      headers: authHeaders,
    });
    assert.equal(unavailable.statusCode, 503);

    await app.inject({
      method: "PUT",
      url: "/simulator/api/components/battery-ecu/behavior",
      headers: authHeaders,
      payload: { behavior: "online" },
    });

    const injected = await app.inject({
      method: "POST",
      url: "/simulator/api/components/battery-ecu/faults",
      headers: authHeaders,
      payload: {
        code: "P0C01",
        name: "Injected test fault",
        severity: "critical",
        status: "active",
      },
    });
    assert.equal(injected.statusCode, 201);

    const faults = await app.inject({
      method: "GET",
      url: "/components/battery-ecu/faults",
      headers: authHeaders,
    });
    assert.equal(
      faults
        .json<{ items: Array<{ code: string }> }>()
        .items.some((fault) => fault.code === "P0C01"),
      true,
    );

    const override = await app.inject({
      method: "PUT",
      url: "/simulator/api/components/battery-ecu/data/pack-voltage",
      headers: authHeaders,
      payload: { value: 360.5 },
    });
    assert.equal(override.statusCode, 200);

    const diagnosticData = await app.inject({
      method: "GET",
      url: "/components/battery-ecu/data/pack-voltage",
      headers: authHeaders,
    });
    assert.equal(diagnosticData.json<{ value: number }>().value, 360.5);

    const wrongType = await app.inject({
      method: "PUT",
      url: "/simulator/api/components/battery-ecu/data/pack-voltage",
      headers: authHeaders,
      payload: { value: "high" },
    });
    assert.equal(wrongType.statusCode, 400);

    const started = await app.inject({
      method: "POST",
      url: "/components/central-hpc/operations/self-test/executions",
      headers: authHeaders,
    });
    assert.equal(started.statusCode, 202);

    const reset = await app.inject({
      method: "POST",
      url: "/simulator/api/reset",
      headers: authHeaders,
    });
    const snapshot = reset.json<{
      entities: Array<{
        id: string;
        behavior: string;
        faults: unknown[];
        data: Array<{ id: string; value: unknown }>;
      }>;
      executions: unknown[];
    }>();
    const battery = snapshot.entities.find((entity) => entity.id === "battery-ecu");
    assert.ok(battery);
    assert.equal(battery.behavior, "online");
    assert.equal(battery.faults.length, 1);
    assert.equal(
      battery.data.find((resource) => resource.id === "pack-voltage")?.value,
      355.2,
    );
    assert.equal(snapshot.executions.length, 0);
  } finally {
    await app.close();
  }
});

test("control API exposes sampled history and filtered subscription events", async () => {
  const clock = new FakeClock();
  const app = await buildServer({
    config: testConfig(),
    clock,
    ids: new SequenceIdGenerator(),
    logger: false,
  });

  try {
    const created = await app.inject({
      method: "POST",
      url: "/simulator/api/subscriptions",
      headers: authHeaders,
      payload: {
        componentIds: ["battery-ecu"],
        resourceIds: ["cell-voltage-delta"],
        eventTypes: ["data.sample", "fault.activated", "fault.cleared"],
      },
    });
    assert.equal(created.statusCode, 201);
    assert.equal(created.headers["cache-control"], "no-store");
    const subscription = created.json<{
      id: string;
      cursor: number;
      filter: { componentIds: string[] };
    }>();
    assert.equal(subscription.filter.componentIds[0], "battery-ecu");

    clock.advance(2_000);
    const history = await app.inject({
      method: "GET",
      url: "/simulator/api/components/battery-ecu/data/cell-voltage-delta/history?limit=5",
      headers: authHeaders,
    });
    assert.equal(history.statusCode, 200);
    const historyBody = history.json<{
      componentId: string;
      resourceId: string;
      items: Array<{
        sequence: number;
        timestamp: string;
        value: number;
        quality: string;
      }>;
    }>();
    assert.equal(historyBody.componentId, "battery-ecu");
    assert.equal(historyBody.resourceId, "cell-voltage-delta");
    assert.ok(historyBody.items.length > 1);
    assert.equal(historyBody.items.at(-1)?.quality, "good");
    assert.equal(typeof historyBody.items.at(-1)?.sequence, "number");
    assert.match(historyBody.items.at(-1)?.timestamp ?? "", /^2026-12-03T/);

    const firstEvents = await app.inject({
      method: "GET",
      url:
        `/simulator/api/subscriptions/${subscription.id}/events` +
        `?afterSequence=${subscription.cursor}&limit=100`,
      headers: authHeaders,
    });
    assert.equal(firstEvents.statusCode, 200);
    const firstBatch = firstEvents.json<{
      cursor: number;
      events: Array<{ type: string; componentId: string; resourceId?: string }>;
    }>();
    assert.ok(
      firstBatch.events.some(
        (event) =>
          event.type === "data.sample" &&
          event.componentId === "battery-ecu" &&
          event.resourceId === "cell-voltage-delta",
      ),
    );
    assert.ok(firstBatch.events.some((event) => event.type === "fault.activated"));

    clock.advance(1_500);
    await app.inject({
      method: "GET",
      url: "/simulator/api/components/battery-ecu/data/cell-voltage-delta/history?limit=5",
      headers: authHeaders,
    });
    const secondEvents = await app.inject({
      method: "GET",
      url:
        `/simulator/api/subscriptions/${subscription.id}/events` +
        `?afterSequence=${firstBatch.cursor}&limit=100`,
      headers: authHeaders,
    });
    assert.equal(secondEvents.statusCode, 200);
    assert.ok(
      secondEvents
        .json<{ events: Array<{ type: string }> }>()
        .events.some((event) => event.type === "fault.cleared"),
    );

    const deleted = await app.inject({
      method: "DELETE",
      url: `/simulator/api/subscriptions/${subscription.id}`,
      headers: authHeaders,
    });
    assert.equal(deleted.statusCode, 204);

    const missing = await app.inject({
      method: "GET",
      url: `/simulator/api/subscriptions/${subscription.id}/events`,
      headers: authHeaders,
    });
    assert.equal(missing.statusCode, 404);
  } finally {
    await app.close();
  }
});

test("control API requires bearer authentication", async () => {
  const app = await buildServer({ config: testConfig(), logger: false });
  try {
    const response = await app.inject({ method: "GET", url: "/simulator/api/state" });
    assert.equal(response.statusCode, 401);
  } finally {
    await app.close();
  }
});

test("custom backends do not expose simulator control routes", async () => {
  const scenario = await loadScenario(pathFromRoot("scenarios/demo.yaml"));
  const backend = new SimulatorBackend(
    scenario,
    new FakeClock(),
    new SequenceIdGenerator(),
  );
  const app = await buildServer({
    config: testConfig(),
    backend,
    backendName: "custom",
    logger: false,
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/simulator/api/state",
      headers: authHeaders,
    });
    assert.equal(response.statusCode, 404);
  } finally {
    await app.close();
  }
});

