import assert from "node:assert/strict";
import { test } from "node:test";
import type { HTTPMethods } from "fastify";
import { loadCoverage } from "../../src/api/coverage.ts";
import { buildServer } from "../../src/server.ts";
import { authHeaders, pathFromRoot, testConfig } from "../helpers.ts";

test("every advertised PoC operation has a registered route", async () => {
  const coverage = await loadCoverage(pathFromRoot("spec/coverage.yaml"));
  const app = await buildServer({ config: testConfig(), coverage, logger: false });
  await app.ready();

  try {
    for (const operation of coverage.operations.filter(
      (candidate) => candidate.status === "simulated",
    )) {
      assert.ok(operation.method);
      assert.ok(operation.path);
      assert.equal(
        app.hasRoute({ method: operation.method as HTTPMethods, url: operation.path }),
        true,
        `${operation.method} ${operation.path} is advertised but not registered`,
      );
    }

    const response = await app.inject({
      method: "GET",
      url: "/capabilities",
      headers: authHeaders,
    });
    assert.equal(response.statusCode, 200);
    const body = response.json<{ items: Array<{ id: string }> }>();
    assert.deepEqual(
      body.items.map((item) => item.id),
      coverage.operations
        .filter((operation) => operation.status === "simulated")
        .map((operation) => operation.id),
    );
  } finally {
    await app.close();
  }
});

