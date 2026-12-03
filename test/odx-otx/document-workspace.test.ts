import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFile,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DiagnosticDocumentWorkspace } from "../../src/backends/odx-otx/document-workspace.ts";
import { MAX_IMPORT_XML_BYTES } from "../../src/backends/odx-otx/safe-xml.ts";
import { SimulatorBackend } from "../../src/backends/simulator/index.ts";
import { loadScenario } from "../../src/backends/simulator/scenario-loader.ts";
import { BackendError } from "../../src/core/backend.ts";
import { buildServer } from "../../src/server.ts";
import {
  authHeaders,
  FakeClock,
  pathFromRoot,
  SequenceIdGenerator,
  testConfig,
} from "../helpers.ts";

interface WorkspaceFixture {
  directory: string;
  paths: {
    odxPath: string;
    otxPath: string;
    bindingsPath: string;
    runtimePath: string;
  };
  odxSource: string;
  otxSource: string;
}

function digest(source: string): string {
  return createHash("sha256").update(source, "utf8").digest("hex");
}

async function createFixture(): Promise<WorkspaceFixture> {
  const directory = await mkdtemp(join(tmpdir(), "sovd-document-workspace-"));
  const paths = {
    odxPath: join(directory, "vehicle.odx-d.xml"),
    otxPath: join(directory, "procedures.otx.xml"),
    bindingsPath: join(directory, "project.yaml"),
    runtimePath: join(directory, "runtime.yaml"),
  };
  await Promise.all([
    copyFile(
      pathFromRoot("diagnostics/fixtures/demo.odx-metadata.xml"),
      paths.odxPath,
    ),
    copyFile(
      pathFromRoot("diagnostics/fixtures/demo.otx-metadata.xml"),
      paths.otxPath,
    ),
    copyFile(pathFromRoot("diagnostics/project.yaml"), paths.bindingsPath),
    copyFile(pathFromRoot("diagnostics/runtime/demo.yaml"), paths.runtimePath),
  ]);
  const [odxSource, otxSource] = await Promise.all([
    readFile(paths.odxPath, "utf8"),
    readFile(paths.otxPath, "utf8"),
  ]);
  return { directory, paths, odxSource, otxSource };
}

test("workspace preserves source and exposes catalog outlines", async () => {
  const fixture = await createFixture();
  try {
    const workspace = new DiagnosticDocumentWorkspace(fixture.paths, {
      odx: digest(fixture.odxSource),
      otx: digest(fixture.otxSource),
    });
    const odx = await workspace.read("odx");
    assert.equal(odx.source, fixture.odxSource);
    assert.equal(odx.fileName, "vehicle.odx-d.xml");
    assert.equal(odx.version, "2.2.0");
    assert.equal(odx.validation.documentValid, true);
    assert.equal(odx.validation.projectValid, true);
    assert.equal(odx.validation.validationLevel, "metadata-subset");
    assert.equal(odx.validation.officialXsdValidated, false);
    assert.equal(odx.runtimeApplied, true);
    assert.equal(odx.requiresRestart, false);
    assert.equal(odx.outline?.kind, "odx");
    if (odx.outline?.kind === "odx") {
      assert.deepEqual(
        odx.outline.variants.map((variant) => variant.id),
        ["BV.CentralHpc", "BV.BatteryEcu", "BV.BodyEcu"],
      );
      assert.ok(
        odx.outline.variants
          .flatMap((variant) => variant.services)
          .some((service) => service.id === "SVC.RunSelfTest"),
      );
    }

    const otx = await workspace.read("otx");
    assert.equal(otx.source, fixture.otxSource);
    assert.equal(otx.outline?.kind, "otx");
    if (otx.outline?.kind === "otx") {
      assert.deepEqual(otx.outline.document.procedures, [
        {
          id: "proc.run-self-test",
          name: "RunSelfTest",
          execution: "runtime-overlay",
        },
      ]);
    }
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("validation separates document errors from project binding errors", async () => {
  const fixture = await createFixture();
  try {
    const workspace = new DiagnosticDocumentWorkspace(fixture.paths);
    const malformed = await workspace.validate("odx", "<ODX>");
    assert.equal(malformed.validation.documentValid, false);
    assert.equal(malformed.validation.projectValid, false);
    assert.equal(malformed.validation.errors[0]?.scope, "document");

    const oversized = await workspace.validate(
      "otx",
      " ".repeat(MAX_IMPORT_XML_BYTES + 1),
    );
    assert.equal(oversized.validation.documentValid, false);
    assert.match(
      oversized.validation.errors[0]?.message ?? "",
      /exceeds the maximum XML size/,
    );

    const projectBreaking = fixture.odxSource.replaceAll(
      "DOP.CpuLoad",
      "DOP.CpuLoadV2",
    );
    const projectResult = await workspace.validate("odx", projectBreaking);
    assert.equal(projectResult.validation.documentValid, true);
    assert.equal(projectResult.validation.projectValid, false);
    assert.equal(projectResult.validation.errors[0]?.scope, "project");
    assert.match(
      projectResult.validation.errors[0]?.message ?? "",
      /DOP\.CpuLoad/,
    );
    assert.equal(
      await readFile(fixture.paths.odxPath, "utf8"),
      fixture.odxSource,
    );
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("save is atomic, project-valid, exact, and protected by optimistic concurrency", async () => {
  const fixture = await createFixture();
  try {
    const workspace = new DiagnosticDocumentWorkspace(fixture.paths, {
      odx: digest(fixture.odxSource),
      otx: digest(fixture.otxSource),
    });
    const broken = fixture.odxSource.replaceAll(
      "DOP.CpuLoad",
      "DOP.CpuLoadV2",
    );
    await assert.rejects(
      workspace.save("odx", broken, digest(fixture.odxSource)),
      (error) =>
        error instanceof BackendError && error.code === "invalid_argument",
    );
    assert.equal(
      await readFile(fixture.paths.odxPath, "utf8"),
      fixture.odxSource,
    );

    const edited = fixture.otxSource.replace(
      'name="SOVD PoC Procedures"',
      'name="Edited SOVD Procedures"',
    );
    assert.notEqual(edited, fixture.otxSource);
    const saved = await workspace.save(
      "otx",
      edited,
      digest(fixture.otxSource),
    );
    assert.equal(saved.source, edited);
    assert.equal(await readFile(fixture.paths.otxPath, "utf8"), edited);
    assert.equal(saved.validation.valid, true);
    assert.equal(saved.runtimeApplied, false);
    assert.equal(saved.requiresRestart, true);
    assert.equal(saved.backupFileName, "procedures.otx.xml.bak");
    assert.equal(
      await readFile(`${fixture.paths.otxPath}.bak`, "utf8"),
      fixture.otxSource,
    );

    await assert.rejects(
      workspace.save("otx", fixture.otxSource, digest(fixture.otxSource)),
      (error) => error instanceof BackendError && error.code === "conflict",
    );
    assert.equal(await readFile(fixture.paths.otxPath, "utf8"), edited);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("workspace rejects symbolic-link document targets without leaking paths", async () => {
  const fixture = await createFixture();
  try {
    const target = join(fixture.directory, "target.xml");
    const link = join(fixture.directory, "linked.xml");
    await writeFile(target, fixture.otxSource, "utf8");
    await symlink(target, link);
    const workspace = new DiagnosticDocumentWorkspace({
      ...fixture.paths,
      otxPath: link,
    });
    await assert.rejects(
      workspace.read("otx"),
      (error) => {
        assert.ok(error instanceof BackendError);
        assert.equal(error.code, "invalid_argument");
        assert.doesNotMatch(error.message, new RegExp(fixture.directory));
        assert.match(error.message, /linked\.xml.*symbolic link/);
        return true;
      },
    );
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("protected document API validates and saves configured documents only", async () => {
  const fixture = await createFixture();
  const config = {
    ...testConfig(),
    backendMode: "odx-otx" as const,
    ...fixture.paths,
  };
  const app = await buildServer({
    config,
    clock: new FakeClock(),
    ids: new SequenceIdGenerator(),
    logger: false,
  });
  try {
    const unauthorized = await app.inject({
      method: "GET",
      url: "/simulator/api/diagnostic-documents/odx",
    });
    assert.equal(unauthorized.statusCode, 401);

    const listed = await app.inject({
      method: "GET",
      url: "/simulator/api/diagnostic-documents",
      headers: authHeaders,
    });
    assert.equal(listed.statusCode, 200);
    const summaries = listed.json<{
      items: Array<{ kind: string; source?: string; validation: { valid: boolean } }>;
    }>().items;
    assert.deepEqual(
      summaries.map((summary) => summary.kind),
      ["odx", "otx"],
    );
    assert.ok(summaries.every((summary) => summary.source === undefined));
    assert.ok(summaries.every((summary) => summary.validation.valid));

    const response = await app.inject({
      method: "GET",
      url: "/simulator/api/diagnostic-documents/odx",
      headers: authHeaders,
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    const document = response.json<{
      source: string;
      sha256: string;
      fileName: string;
      validation: { valid: boolean };
    }>();
    assert.equal(document.source, fixture.odxSource);
    assert.equal(document.fileName, "vehicle.odx-d.xml");
    assert.equal(document.validation.valid, true);
    assert.doesNotMatch(response.body, new RegExp(fixture.directory));

    const invalidCandidate = fixture.odxSource.replaceAll(
      "DOP.CpuLoad",
      "DOP.CpuLoadV2",
    );
    const validation = await app.inject({
      method: "POST",
      url: "/simulator/api/diagnostic-documents/odx/validate",
      headers: authHeaders,
      payload: { source: invalidCandidate },
    });
    assert.equal(validation.statusCode, 200);
    assert.equal(
      validation.json<{ validation: { documentValid: boolean } }>().validation
        .documentValid,
      true,
    );
    assert.equal(
      validation.json<{ validation: { projectValid: boolean } }>().validation
        .projectValid,
      false,
    );

    const rejectedSave = await app.inject({
      method: "PUT",
      url: "/simulator/api/diagnostic-documents/odx",
      headers: authHeaders,
      payload: {
        source: invalidCandidate,
        expectedSha256: document.sha256,
      },
    });
    assert.equal(rejectedSave.statusCode, 400);
    assert.equal(await readFile(fixture.paths.odxPath, "utf8"), fixture.odxSource);
  } finally {
    await app.close();
    await rm(fixture.directory, { recursive: true, force: true });
  }
});

test("document API is absent for scenario and custom backend compositions", async () => {
  const scenarioApp = await buildServer({ config: testConfig(), logger: false });
  try {
    const response = await scenarioApp.inject({
      method: "GET",
      url: "/simulator/api/diagnostic-documents/odx",
      headers: authHeaders,
    });
    assert.equal(response.statusCode, 404);
  } finally {
    await scenarioApp.close();
  }

  const scenario = await loadScenario(pathFromRoot("scenarios/demo.yaml"));
  const backend = new SimulatorBackend(
    scenario,
    new FakeClock(),
    new SequenceIdGenerator(),
  );
  const customApp = await buildServer({
    config: { ...testConfig(), backendMode: "odx-otx" },
    backend,
    backendName: "custom",
    logger: false,
  });
  try {
    const response = await customApp.inject({
      method: "GET",
      url: "/simulator/api/diagnostic-documents/otx",
      headers: authHeaders,
    });
    assert.equal(response.statusCode, 404);
  } finally {
    await customApp.close();
  }
});
