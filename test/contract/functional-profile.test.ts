import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { test } from "node:test";
import type { HTTPMethods } from "fastify";
import { parse } from "yaml";
import { loadCoverage } from "../../src/api/coverage.ts";
import { buildServer } from "../../src/server.ts";
import { pathFromRoot, testConfig } from "../helpers.ts";

interface FunctionalArea {
  id: string;
  implementationStatus: string;
  limitations: string[];
  functionalIntent: string[];
  formalRules: string[];
  operationIds: string[];
  appliesTo?: string;
  evidence: string[];
}

interface FunctionalProfile {
  schemaVersion: number;
  profile: string;
  reference: {
    family: string;
    functional: {
      standard: string;
      role: string;
    };
    formal: {
      standard: string;
      role: string;
    };
    normativeContractInstalled: boolean;
    normativeForIso: boolean;
  };
  scope: {
    conformityAssessment: string;
    interoperabilityClaim: string;
  };
  claims: {
    conformity: boolean;
    certification: boolean;
  };
  contract: {
    id: string;
    document: string;
    transport: string;
    representation: string;
    routeInventory: string;
    schemaAuthority: string;
    stability: string;
    evidence: string[];
  };
  boundaries: {
    projectExtensions: Array<{
      id: string;
      status: string;
      description: string;
    }>;
    deferredOperationIds: string[];
    excludedOperationIds: string[];
    notImplemented: string[];
  };
  areas: FunctionalArea[];
}

function collectStringValues(value: unknown, result: string[] = []): string[] {
  if (typeof value === "string") {
    result.push(value.toLowerCase());
  } else if (Array.isArray(value)) {
    for (const item of value) collectStringValues(item, result);
  } else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) collectStringValues(item, result);
  }
  return result;
}

test("functional/formal profile traces the implemented surface without a conformity claim", async () => {
  const profile = parse(
    await readFile(pathFromRoot("spec/functional-profile.yaml"), "utf8"),
  ) as FunctionalProfile;
  const coverage = await loadCoverage(pathFromRoot("spec/coverage.yaml"));
  const app = await buildServer({ config: testConfig(), coverage, logger: false });
  await app.ready();

  try {
    assert.equal(profile.schemaVersion, 1);
    assert.equal(profile.reference.family, "ISO 17978");
    assert.deepEqual(profile.reference.functional, {
      standard: "ISO 17978-2:2026",
      role: "functional-reference",
    });
    assert.deepEqual(profile.reference.formal, {
      standard: "ISO 17978-3:2026",
      role: "api-reference",
    });
    assert.equal(profile.reference.normativeContractInstalled, false);
    assert.equal(profile.reference.normativeForIso, false);
    assert.equal(profile.scope.conformityAssessment, "out-of-scope");
    assert.equal(profile.scope.interoperabilityClaim, "none");
    assert.equal(profile.claims.conformity, false);
    assert.equal(profile.claims.certification, false);
    assert.equal(profile.contract.id, "sovd-poc");
    assert.equal(profile.contract.document, "spec/sovd-poc.openapi.yaml");
    assert.equal(profile.contract.transport, "HTTP");
    assert.equal(profile.contract.representation, "JSON");
    assert.equal(profile.contract.routeInventory, "spec/coverage.yaml");
    assert.equal(
      profile.contract.schemaAuthority,
      "project-openapi-and-fastify-runtime-json-schema",
    );
    assert.equal(profile.contract.stability, "provisional");
    await access(pathFromRoot(profile.contract.document));
    assert.deepEqual(profile.contract.evidence, [
      "src/api/schemas.ts",
      "test/contract/openapi-profile.test.ts",
      "test/contract/functional-profile.test.ts",
    ]);
    for (const evidencePath of profile.contract.evidence) {
      await access(pathFromRoot(evidencePath));
    }

    assert.deepEqual(
      profile.boundaries.projectExtensions.map(({ id, status }) => ({ id, status })),
      [
        { id: "sampled-data-metadata", status: "project-extension" },
        { id: "simulator-history-and-subscription", status: "project-extension" },
      ],
    );
    assert.deepEqual(profile.boundaries.notImplemented, [
      "server-discovery",
      "offline-capability-description",
    ]);

    const operationIdsWithStatus = (status: string) =>
      coverage.operations
        .filter((operation) => operation.status === status)
        .map((operation) => operation.id)
        .sort();
    assert.deepEqual(
      [...profile.boundaries.deferredOperationIds].sort(),
      operationIdsWithStatus("deferred"),
    );
    assert.deepEqual(
      [...profile.boundaries.excludedOperationIds].sort(),
      operationIdsWithStatus("excluded"),
    );

    const requiredAreas = [
      "capability-description",
      "entity-discovery",
      "fault-management",
      "data-resources",
      "operation-control",
      "authentication-authorization",
    ];
    assert.deepEqual(
      profile.areas.map((area) => area.id),
      requiredAreas,
    );

    const simulated = coverage.operations.filter(
      (operation) => operation.status === "simulated",
    );
    const simulatedById = new Map(simulated.map((operation) => [operation.id, operation]));
    const tracedOperationIds = profile.areas.flatMap((area) => area.operationIds);
    assert.deepEqual(tracedOperationIds.sort(), [...simulatedById.keys()].sort());

    for (const area of profile.areas) {
      assert.equal(area.implementationStatus, "partial-provisional");
      assert.ok(area.limitations.length > 0, `${area.id} needs explicit limitations`);
      assert.ok(area.functionalIntent.length > 0, `${area.id} needs functional intent`);
      assert.ok(area.formalRules.length > 0, `${area.id} needs formal rules`);
      assert.ok(area.evidence.length > 0, `${area.id} needs evidence`);
      for (const evidencePath of area.evidence) {
        await access(pathFromRoot(evidencePath));
      }
      for (const operationId of area.operationIds) {
        const operation = simulatedById.get(operationId);
        assert.ok(operation, `${area.id} traces unknown operation '${operationId}'`);
        assert.ok(operation.method);
        assert.ok(operation.path);
        assert.equal(
          app.hasRoute({
            method: operation.method as HTTPMethods,
            url: operation.path,
          }),
          true,
          `${area.id} traces unregistered operation '${operationId}'`,
        );
      }
    }

    const auth = profile.areas.find(
      (area) => area.id === "authentication-authorization",
    );
    assert.equal(auth?.appliesTo, "all-profile-operations");
    assert.deepEqual(auth?.operationIds, []);

    const forbiddenClaimValues = new Set([
      "conformant",
      "certified",
      "compliant",
      "iso-conformant",
      "iso-certified",
    ]);
    for (const value of collectStringValues(profile)) {
      assert.equal(
        forbiddenClaimValues.has(value),
        false,
        `functional profile contains forbidden claim value '${value}'`,
      );
    }
  } finally {
    await app.close();
  }
});
