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

