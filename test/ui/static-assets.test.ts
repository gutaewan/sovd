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
    assert.match(html.body, /Live feed/);
    assert.match(html.body, /disconnect-button/);
    assert.match(html.body, /component-overview/);
    assert.match(html.body, /snapshot-panel/);
    assert.match(html.body, /activity-drawer/);
    assert.match(html.body, /model-profile/);
    assert.match(html.body, /model-sources/);
    assert.match(html.body, /metadata-subset \/ experimental/);
    assert.match(html.body, /diagnostic-workbench/);
    assert.match(html.body, /workbench-editor/);
    assert.match(html.body, /ODX \/ OTX Workbench/);
    assert.match(html.body, /Save validated draft/);
    assert.match(html.body, /server is restarted/);
    assert.match(html.headers["content-security-policy"] ?? "", /default-src 'self'/);
    assert.equal(html.headers["x-content-type-options"], "nosniff");

    const css = await app.inject({ method: "GET", url: "/simulator/styles.css" });
    assert.equal(css.statusCode, 200);
    assert.match(css.headers["content-type"] ?? "", /^text\/css/);
    assert.match(css.body, /\.signal-chart/);
    assert.match(css.body, /\.quality-good/);
    assert.match(css.body, /prefers-reduced-motion/);
    assert.match(css.body, /height: calc\(100dvh - 8\.25rem\)/);
    assert.match(css.body, /\.control-drawer/);
    assert.match(css.body, /\.signal-overview-list/);
    assert.match(css.body, /max-height: 10\.5rem/);
    assert.match(css.body, /\.metric-model/);
    assert.match(css.body, /\.model-validation/);
    assert.match(css.body, /\.diagnostic-workbench/);
    assert.match(css.body, /\.workbench-panel/);
    assert.match(css.body, /\.xml-editor/);
    assert.match(css.body, /\.validation-badge/);

    const javascript = await app.inject({ method: "GET", url: "/simulator/app.js" });
    assert.equal(javascript.statusCode, 200);
    assert.match(javascript.headers["content-type"] ?? "", /javascript/);
    assert.match(javascript.body, /simulator\/api\/state/);
    assert.match(javascript.body, /simulator\/api\/subscriptions/);
    assert.match(javascript.body, /\/history\?limit=120/);
    assert.match(javascript.body, /data\.sample/);
    assert.match(javascript.body, /fault\.activated/);
    assert.match(javascript.body, /timestamp/);
    assert.match(javascript.body, /quality/);
    assert.match(javascript.body, /sequence/);
    assert.match(javascript.body, /drawSignalChart/);
    assert.match(javascript.body, /renderComponentOverview/);
    assert.match(javascript.body, /GET", "\/readyz"/);
    assert.match(javascript.body, /renderDiagnosticProvenance/);
    assert.match(javascript.body, /source\.sha256\.slice\(0, 8\)/);
    assert.match(javascript.body, /simulator\/api\/diagnostic-documents/);
    assert.match(javascript.body, /expectedSha256/);
    assert.match(javascript.body, /normalizeDocumentValidation/);
    assert.match(javascript.body, /officialXsdValidated/);
    assert.match(javascript.body, /workbench\.available/);
    assert.match(javascript.body, /validatedSource !== document\.draftSource/);
    assert.match(javascript.body, /data-control-drawer/);
    assert.match(javascript.body, /openControlDrawers/);
    assert.match(javascript.body, /preserveControls/);
    assert.match(javascript.body, /fault\.status === "active"/);
    assert.match(javascript.body, /new AbortController\(\)/);
    assert.match(javascript.body, /subscriptionGeneration/);
    assert.match(javascript.body, /isCurrentSubscription/);
    assert.match(javascript.body, /nextPollDelay = 1500/);
    assert.match(javascript.body, /scheduleEventPoll\(nextPollDelay, expectedGeneration\)/);
    assert.match(javascript.body, /batch\?\.revision/);
    assert.match(javascript.body, /batch\?\.currentTime/);
    assert.match(
      javascript.body,
      /const generation = await stopSubscription\(\{ requestDelete: true, record: false \}\)/,
    );
    assert.match(
      javascript.body,
      /model\.connected = false;\s+await stopSubscription\(\{ requestDelete: true, record: false \}\)/,
    );
    assert.doesNotMatch(javascript.body, /eventPollInFlight/);
  } finally {
    await app.close();
  }
});

