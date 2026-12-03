import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../../src/platform/config.ts";

test("non-loopback binding rejects disabled authentication", () => {
  assert.throws(
    () => loadConfig({ HOST: "0.0.0.0", AUTH_MODE: "off" }, process.cwd()),
    /only allowed on a loopback HOST/,
  );
});

test("non-loopback binding rejects the documented default token", () => {
  assert.throws(
    () => loadConfig({ HOST: "0.0.0.0" }, process.cwd()),
    /non-default SOVD_DEV_TOKEN/,
  );
});

test("non-loopback binding accepts an explicit development token", () => {
  const config = loadConfig(
    { HOST: "0.0.0.0", AUTH_MODE: "dev", SOVD_DEV_TOKEN: "local-secret" },
    process.cwd(),
  );
  assert.equal(config.host, "0.0.0.0");
  assert.equal(config.devToken, "local-secret");
});

test("ODX/OTX import-backed simulator is the default backend", () => {
  const config = loadConfig({}, "/workspace");
  assert.equal(config.backendMode, "odx-otx");
  assert.equal(
    config.odxPath,
    "/workspace/diagnostics/fixtures/demo.odx-metadata.xml",
  );
  assert.equal(config.diagnosticBindingsPath, "/workspace/diagnostics/project.yaml");
});

test("backend mode rejects unknown values", () => {
  assert.throws(
    () => loadConfig({ BACKEND_MODE: "odx" }, process.cwd()),
    /BACKEND_MODE must be 'odx-otx' or 'scenario'/,
  );
});

