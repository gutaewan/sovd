import assert from "node:assert/strict";
import { test } from "node:test";
import { SimulatorBackend } from "../../src/backends/simulator/index.ts";
import { loadScenario } from "../../src/backends/simulator/scenario-loader.ts";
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

test("simulator satisfies the diagnostic backend contract", async (context) => {
  await context.test("discovers configured components", async () => {
    const { backend } = await createBackend();
    const entities = await backend.listEntities();
    assert.deepEqual(
      entities.map((entity) => entity.id),
      ["central-hpc", "battery-ecu", "body-ecu"],
    );
  });

  await context.test("deletes a fault and exposes the changed state", async () => {
    const { backend } = await createBackend();
    assert.equal((await backend.listFaults("battery-ecu")).length, 1);
    await backend.deleteFault("battery-ecu", "fault-p0a80");
    assert.equal((await backend.listFaults("battery-ecu")).length, 0);
  });

  await context.test("writes writable data and rejects read-only data", async () => {
    const { backend } = await createBackend();
    const updated = await backend.writeDataResource(
      "battery-ecu",
      "state-of-charge",
      81,
    );
    assert.equal(updated.value, 81);
    assert.equal(
      (await backend.getDataResource("battery-ecu", "state-of-charge")).value,
      81,
    );

    await assert.rejects(
      backend.writeDataResource("battery-ecu", "pack-voltage", 360),
      (error: unknown) => error instanceof BackendError && error.code === "conflict",
    );

    await assert.rejects(
      backend.writeDataResource("battery-ecu", "state-of-charge", "full"),
      (error: unknown) =>
        error instanceof BackendError && error.code === "invalid_argument",
    );
  });

  await context.test("advances an operation without sleeping", async () => {
    const { backend, clock } = await createBackend();
    const execution = await backend.startOperation("central-hpc", "self-test");
    assert.equal(execution.id, "exec-0001");
    assert.equal(execution.state, "running");

    clock.advance(999);
    assert.equal(
      (await backend.getExecution("central-hpc", "self-test", execution.id)).state,
      "running",
    );

    clock.advance(1);
    const completed = await backend.getExecution(
      "central-hpc",
      "self-test",
      execution.id,
    );
    assert.equal(completed.state, "succeeded");
    assert.deepEqual(completed.result, { passed: true });
  });
});

