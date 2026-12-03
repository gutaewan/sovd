import assert from "node:assert/strict";
import { test } from "node:test";
import type { Execution } from "../../src/core/types.ts";
import { buildServer } from "../../src/server.ts";
import { authHeaders, FakeClock, SequenceIdGenerator, testConfig } from "../helpers.ts";

test("demo flow changes simulator state through HTTP", async () => {
  const clock = new FakeClock();
  const app = await buildServer({
    config: testConfig(),
    clock,
    ids: new SequenceIdGenerator(),
    logger: false,
  });

  try {
    const components = await app.inject({
      method: "GET",
      url: "/components",
      headers: authHeaders,
    });
    assert.equal(components.statusCode, 200);
    assert.equal(components.json<{ items: unknown[] }>().items.length, 3);

    const faultsBefore = await app.inject({
      method: "GET",
      url: "/components/battery-ecu/faults",
      headers: authHeaders,
    });
    assert.equal(faultsBefore.json<{ items: unknown[] }>().items.length, 1);

    const deletion = await app.inject({
      method: "DELETE",
      url: "/components/battery-ecu/faults/fault-p0a80",
      headers: authHeaders,
    });
    assert.equal(deletion.statusCode, 204);

    const faultsAfter = await app.inject({
      method: "GET",
      url: "/components/battery-ecu/faults",
      headers: authHeaders,
    });
    assert.equal(faultsAfter.json<{ items: unknown[] }>().items.length, 0);

    const dataWrite = await app.inject({
      method: "PUT",
      url: "/components/battery-ecu/data/state-of-charge",
      headers: authHeaders,
      payload: { value: 81 },
    });
    assert.equal(dataWrite.statusCode, 200);
    assert.equal(dataWrite.json<{ value: number }>().value, 81);

    const started = await app.inject({
      method: "POST",
      url: "/components/central-hpc/operations/self-test/executions",
      headers: authHeaders,
    });
    assert.equal(started.statusCode, 202);
    assert.equal(started.headers.location?.endsWith("/exec-0001"), true);
    const execution = started.json<Execution>();
    assert.equal(execution.state, "running");

    clock.advance(1000);
    const completed = await app.inject({
      method: "GET",
      url: started.headers.location,
      headers: authHeaders,
    });
    assert.equal(completed.statusCode, 200);
    assert.equal(completed.json<Execution>().state, "succeeded");
  } finally {
    await app.close();
  }
});

