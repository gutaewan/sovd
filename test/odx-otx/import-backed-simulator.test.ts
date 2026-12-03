import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createOdxOtxImportBackend,
  loadDiagnosticProject,
  projectToScenario,
  type OdxOtxProjectPaths,
} from "../../src/backends/odx-otx/index.ts";
import { buildServer } from "../../src/server.ts";
import {
  authHeaders,
  FakeClock,
  pathFromRoot,
  SequenceIdGenerator,
  testConfig,
} from "../helpers.ts";

function projectPaths(): OdxOtxProjectPaths {
  return {
    odxPath: pathFromRoot("diagnostics/fixtures/demo.odx-metadata.xml"),
    otxPath: pathFromRoot("diagnostics/fixtures/demo.otx-metadata.xml"),
    bindingsPath: pathFromRoot("diagnostics/project.yaml"),
    runtimePath: pathFromRoot("diagnostics/runtime/demo.yaml"),
  };
}

test("imports ODX/OTX metadata and builds a deterministic simulator", async () => {
  const project = await loadDiagnosticProject(projectPaths());

  assert.equal(project.profile, "odx-otx-import-v1");
  assert.equal(project.name, "odx-otx-demo-vehicle");
  assert.deepEqual(
    project.sources.map(({ kind, version }) => ({ kind, version })),
    [
      { kind: "odx", version: "2.2.0" },
      { kind: "otx", version: "1.0.0" },
    ],
  );
  assert.deepEqual(
    project.entities.map((entity) => entity.id),
    ["central-hpc", "battery-ecu", "body-ecu"],
  );
  assert.equal(project.procedures[0]?.name, "RunSelfTest");

  const scenario = projectToScenario(project);
  const central = scenario.entities.find((entity) => entity.id === "central-hpc");
  const battery = scenario.entities.find((entity) => entity.id === "battery-ecu");
  const body = scenario.entities.find((entity) => entity.id === "body-ecu");
  assert.ok(central);
  assert.ok(battery);
  assert.ok(body);
  assert.deepEqual(central.data, [
    {
      id: "cpu-load",
      name: "CPU load",
      value: 23,
      unit: "percent",
      writable: false,
      simulation: {
        kind: "sine",
        amplitude: 18,
        periodMs: 6_000,
        min: 0,
        max: 100,
      },
    },
    {
      id: "diagnostic-mode",
      name: "Diagnostic mode",
      value: "normal",
      writable: true,
    },
  ]);
  assert.deepEqual(battery.data, [
    {
      id: "state-of-charge",
      name: "State of charge",
      value: 78,
      unit: "percent",
      writable: true,
      simulation: {
        kind: "linear",
        ratePerSecond: -0.1,
        min: 0,
        max: 100,
      },
    },
    {
      id: "pack-voltage",
      name: "Pack voltage",
      value: 355.2,
      unit: "V",
      writable: false,
      simulation: { kind: "sine", amplitude: 2.4, periodMs: 8_000 },
    },
    {
      id: "cell-voltage-delta",
      name: "Cell voltage delta",
      value: 0.06,
      unit: "V",
      writable: false,
      simulation: {
        kind: "sine",
        amplitude: 0.08,
        periodMs: 8_000,
        min: 0,
      },
    },
  ]);
  assert.deepEqual(battery.faults, [
    {
      id: "fault-p0a80",
      code: "P0A80",
      name: "Replace hybrid battery pack",
      severity: "warning",
      status: "active",
    },
  ]);
  assert.deepEqual(battery.faultRules, [
    {
      id: "cell-voltage-imbalance",
      resourceId: "cell-voltage-delta",
      operator: "gt",
      threshold: 0.12,
      fault: {
        id: "auto-cell-voltage-imbalance",
        code: "P0C01",
        name: "Cell voltage imbalance",
        severity: "critical",
        status: "active",
      },
    },
  ]);
  assert.deepEqual(body.data, [
    {
      id: "door-lock-state",
      name: "Door lock state",
      value: "locked",
      writable: true,
    },
  ]);

  const clock = new FakeClock();
  const bundle = await createOdxOtxImportBackend(
    projectPaths(),
    clock,
    new SequenceIdGenerator(),
  );
  assert.equal(bundle.profile, "odx-otx-import-v1");
  assert.deepEqual(
    (await bundle.backend.listEntities()).map((entity) => entity.id),
    ["central-hpc", "battery-ecu", "body-ecu"],
  );
  assert.equal(
    (await bundle.backend.getDataResource("battery-ecu", "state-of-charge")).value,
    78,
  );
  assert.deepEqual(
    (await bundle.backend.listFaults("battery-ecu")).map((fault) => fault.id),
    ["fault-p0a80"],
  );

  const execution = await bundle.backend.startOperation("central-hpc", "self-test");
  assert.equal(execution.state, "running");
  clock.advance(1_000);
  const completed = await bundle.backend.getExecution(
    "central-hpc",
    "self-test",
    execution.id,
  );
  assert.equal(completed.state, "succeeded");
  assert.deepEqual(completed.result, { passed: true });
});

test("server composes the ODX/OTX import backend and discloses its validation level", async () => {
  const config = { ...testConfig(), backendMode: "odx-otx" as const };
  const app = await buildServer({
    config,
    clock: new FakeClock(),
    ids: new SequenceIdGenerator(),
    logger: false,
  });

  try {
    const readiness = await app.inject({ method: "GET", url: "/readyz" });
    assert.equal(readiness.statusCode, 200);
    const body = readiness.json() as {
      status: string;
      backend: string;
      diagnosticModel: {
        profile: string;
        validation: string;
        sources: Array<{ kind: string; version: string; sha256: string }>;
      };
    };
    assert.equal(body.status, "ready");
    assert.equal(body.backend, "odx-otx-import");
    assert.equal(body.diagnosticModel.profile, "odx-otx-import-v1");
    assert.equal(body.diagnosticModel.validation, "metadata-subset");
    assert.deepEqual(
      body.diagnosticModel.sources.map(({ kind, version }) => ({ kind, version })),
      [
        { kind: "odx", version: "2.2.0" },
        { kind: "otx", version: "1.0.0" },
      ],
    );
    for (const source of body.diagnosticModel.sources) {
      assert.match(source.sha256, /^[a-f0-9]{64}$/);
    }

    const components = await app.inject({
      method: "GET",
      url: "/components",
      headers: authHeaders,
    });
    assert.equal(components.statusCode, 200);
    assert.deepEqual(
      (components.json() as { items: Array<{ id: string }> }).items.map(
        (item) => item.id,
      ),
      ["central-hpc", "battery-ecu", "body-ecu"],
    );
  } finally {
    await app.close();
  }
});
