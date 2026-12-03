import assert from "node:assert/strict";
import { test } from "node:test";
import { buildServer } from "../../src/server.ts";
import { authHeaders, testConfig } from "../helpers.ts";

test("protected routes reject missing credentials", async () => {
  const app = await buildServer({ config: testConfig(), logger: false });
  try {
    const response = await app.inject({ method: "GET", url: "/components" });
    assert.equal(response.statusCode, 401);
    assert.equal(response.json<{ error: { code: string } }>().error.code, "unauthorized");
  } finally {
    await app.close();
  }
});

test("unknown routes use the common error envelope", async () => {
  const app = await buildServer({ config: testConfig(), logger: false });
  try {
    const response = await app.inject({ method: "GET", url: "/not-a-route" });
    assert.equal(response.statusCode, 404);
    const body = response.json<{
      error: { code: string; message: string; requestId: string };
    }>();
    assert.equal(body.error.code, "not_found");
    assert.ok(body.error.requestId);
  } finally {
    await app.close();
  }
});

test("invalid data types map to HTTP 400", async () => {
  const app = await buildServer({ config: testConfig(), logger: false });
  try {
    const response = await app.inject({
      method: "PUT",
      url: "/components/battery-ecu/data/state-of-charge",
      headers: authHeaders,
      payload: { value: "full" },
    });
    assert.equal(response.statusCode, 400);
    assert.equal(
      response.json<{ error: { code: string } }>().error.code,
      "invalid_argument",
    );
  } finally {
    await app.close();
  }
});

test("offline backend errors map to HTTP 503", async () => {
  const app = await buildServer({
    config: testConfig("scenarios/ecu-offline.yaml"),
    logger: false,
  });
  try {
    const response = await app.inject({
      method: "GET",
      url: "/components/battery-ecu/faults",
      headers: authHeaders,
    });
    assert.equal(response.statusCode, 503);
    assert.equal(response.json<{ error: { code: string } }>().error.code, "offline");
  } finally {
    await app.close();
  }
});

test("timeout backend errors map to HTTP 504", async () => {
  const app = await buildServer({
    config: testConfig("scenarios/operation-timeout.yaml"),
    logger: false,
  });
  try {
    const response = await app.inject({
      method: "POST",
      url: "/components/central-hpc/operations/self-test/executions",
      headers: authHeaders,
    });
    assert.equal(response.statusCode, 504);
    assert.equal(response.json<{ error: { code: string } }>().error.code, "timeout");

    const missing = await app.inject({
      method: "POST",
      url: "/components/central-hpc/operations/not-configured/executions",
      headers: authHeaders,
    });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.json<{ error: { code: string } }>().error.code, "not_found");
  } finally {
    await app.close();
  }
});


