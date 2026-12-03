import assert from "node:assert/strict";
import { test } from "node:test";
import { buildServer } from "../../src/server.ts";
import { testConfig } from "../helpers.ts";

test("simulator UI serves local assets with security headers", async () => {
  const app = await buildServer({ config: testConfig(), logger: false });
  try {
    const html = await app.inject({ method: "GET", url: "/simulator" });
    assert.equal(html.statusCode, 200);
    assert.match(html.headers["content-type"] ?? "", /^text\/html/);
    assert.match(html.body, /SOVD Lab Console/);
    assert.match(html.headers["content-security-policy"] ?? "", /default-src 'self'/);
    assert.equal(html.headers["x-content-type-options"], "nosniff");

    const css = await app.inject({ method: "GET", url: "/simulator/styles.css" });
    assert.equal(css.statusCode, 200);
    assert.match(css.headers["content-type"] ?? "", /^text\/css/);

    const javascript = await app.inject({ method: "GET", url: "/simulator/app.js" });
    assert.equal(javascript.statusCode, 200);
    assert.match(javascript.headers["content-type"] ?? "", /javascript/);
    assert.match(javascript.body, /simulator\/api\/state/);
  } finally {
    await app.close();
  }
});

