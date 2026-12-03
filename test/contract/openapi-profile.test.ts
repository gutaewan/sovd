import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { HTTPMethods, LightMyRequestResponse } from "fastify";
import { parse } from "yaml";
import { loadCoverage } from "../../src/api/coverage.ts";
import {
  capabilityResponseSchema,
  dataResourceListSchema,
  dataResourceSchema,
  entityListSchema,
  entitySchema,
  errorEnvelopeSchema,
  executionSchema,
  faultListSchema,
  faultSchema,
  operationListSchema,
  operationSchema,
} from "../../src/api/schemas.ts";
import { buildServer } from "../../src/server.ts";
import {
  authHeaders,
  FakeClock,
  pathFromRoot,
  SequenceIdGenerator,
  testConfig,
} from "../helpers.ts";

type JsonRecord = Record<string, unknown>;

const httpMethods = new Set(["get", "post", "put", "delete", "patch"]);
const jsonContentType = /^application\/json(?:;|$)/;

function record(value: unknown, path: string): JsonRecord {
  assert.equal(typeof value, "object", `${path} must be an object`);
  assert.notEqual(value, null, `${path} must be an object`);
  assert.equal(Array.isArray(value), false, `${path} must be an object`);
  return value as JsonRecord;
}

function resolveReference(document: JsonRecord, reference: string): unknown {
  assert.match(reference, /^#\//, `Only local references are supported: ${reference}`);
  return reference
    .slice(2)
    .split("/")
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
    .reduce<unknown>((value, part) => record(value, reference)[part], document);
}

function dereference(document: JsonRecord, value: unknown): JsonRecord {
  const candidate = record(value, "schema");
  return typeof candidate.$ref === "string"
    ? dereference(document, resolveReference(document, candidate.$ref))
    : candidate;
}

function assertLocalReferencesResolve(
  document: JsonRecord,
  value: unknown,
  path = "$",
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertLocalReferencesResolve(document, item, `${path}[${index}]`),
    );
    return;
  }
  if (typeof value !== "object" || value === null) return;

  for (const [key, item] of Object.entries(value)) {
    const itemPath = `${path}.${key}`;
    if (key === "$ref") {
      assert.equal(typeof item, "string", `${itemPath} must be a string`);
      const resolved = resolveReference(document, item as string);
      assert.notEqual(resolved, undefined, `${itemPath} does not resolve`);
    } else {
      assertLocalReferencesResolve(document, item, itemPath);
    }
  }
}

function normalizeSchema(document: JsonRecord, value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeSchema(document, item));
  }
  if (typeof value !== "object" || value === null) return value;

  const candidate = value as JsonRecord;
  if (typeof candidate.$ref === "string") {
    return normalizeSchema(document, resolveReference(document, candidate.$ref));
  }

  return Object.fromEntries(
    Object.entries(candidate)
      .filter(([key]) => key !== "example")
      .map(([key, item]) => [key, normalizeSchema(document, item)]),
  );
}

function pathParameters(
  document: JsonRecord,
  pathItem: JsonRecord,
  operation: JsonRecord,
  path: string,
): JsonRecord[] {
  const sources = [pathItem.parameters, operation.parameters];
  const result: JsonRecord[] = [];
  for (const source of sources) {
    if (source === undefined) continue;
    assert.ok(Array.isArray(source), `${path}.parameters must be an array`);
    for (const parameter of source) {
      const resolved = dereference(document, parameter);
      if (resolved.in === "path") result.push(resolved);
    }
  }
  return result;
}

function assertSchema(
  document: JsonRecord,
  value: unknown,
  rawSchema: unknown,
  path = "$",
): void {
  const schema = dereference(document, rawSchema);
  if (schema.const !== undefined) {
    assert.deepEqual(value, schema.const, `${path} must equal schema const`);
  }
  if (Array.isArray(schema.enum)) {
    assert.ok(schema.enum.includes(value), `${path} must be one of ${schema.enum.join(", ")}`);
  }

  if (schema.type === "object") {
    const candidate = record(value, path);
    const properties = record(schema.properties ?? {}, `${path}.properties`);
    for (const required of (schema.required as string[] | undefined) ?? []) {
      assert.ok(Object.hasOwn(candidate, required), `${path}.${required} is required`);
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(candidate)) {
        assert.ok(Object.hasOwn(properties, key), `${path}.${key} is not declared`);
      }
    }
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (Object.hasOwn(candidate, key)) {
        assertSchema(document, candidate[key], propertySchema, `${path}.${key}`);
      }
    }
    return;
  }

  if (schema.type === "array") {
    assert.ok(Array.isArray(value), `${path} must be an array`);
    if (schema.uniqueItems === true) {
      assert.equal(
        new Set(value.map((item) => JSON.stringify(item))).size,
        value.length,
        `${path} items must be unique`,
      );
    }
    for (const [index, item] of value.entries()) {
      assertSchema(document, item, schema.items ?? {}, `${path}[${index}]`);
    }
    return;
  }

  if (schema.type === "string") {
    if (typeof value !== "string") {
      assert.fail(`${path} must be a string`);
    }
    if (typeof schema.minLength === "number") {
      assert.ok(value.length >= schema.minLength, `${path} is too short`);
    }
    if (schema.format === "date-time") {
      assert.equal(Number.isNaN(Date.parse(value)), false, `${path} must be a date-time`);
    }
    return;
  }

  if (schema.type === "boolean") {
    assert.equal(typeof value, "boolean", `${path} must be a boolean`);
    return;
  }

  if (schema.type === "integer") {
    assert.ok(Number.isInteger(value), `${path} must be an integer`);
    if (typeof schema.minimum === "number") {
      assert.ok(Number(value) >= schema.minimum, `${path} is below minimum`);
    }
    return;
  }

  if (schema.type === "number") {
    assert.equal(typeof value, "number", `${path} must be a number`);
    assert.ok(Number.isFinite(value), `${path} must be finite`);
  }
}

function fastifyPath(openApiPath: string): string {
  return openApiPath.replaceAll(/\{([^}]+)\}/g, ":$1");
}

function operationAt(
  document: JsonRecord,
  path: string,
  method: string,
): JsonRecord {
  return record(record(document.paths, "paths")[path], path)[method] as JsonRecord;
}

function responseSchema(
  document: JsonRecord,
  path: string,
  method: string,
  status: number,
): JsonRecord {
  const operation = operationAt(document, path, method);
  const responses = record(operation.responses, `${method} ${path}.responses`);
  const response = dereference(document, responses[String(status)]);
  const content = record(response.content, `${method} ${path}.${status}.content`);
  const json = record(content["application/json"], "application/json");
  return record(json.schema, "response schema");
}

function validateResponse(
  document: JsonRecord,
  response: LightMyRequestResponse,
  path: string,
  method: string,
  status: number,
): unknown {
  assert.equal(response.statusCode, status, `${method.toUpperCase()} ${path}`);
  assert.match(
    response.headers["content-type"] ?? "",
    jsonContentType,
    `${method.toUpperCase()} ${path} must return application/json`,
  );
  const body = response.json<unknown>();
  assertSchema(document, body, responseSchema(document, path, method, status));
  return body;
}

async function loadOpenApi(): Promise<JsonRecord> {
  return record(
    parse(await readFile(pathFromRoot("spec/sovd-poc.openapi.yaml"), "utf8")),
    "OpenAPI document",
  );
}

test("project OpenAPI response schemas exactly match Fastify runtime schemas", async () => {
  const document = await loadOpenApi();
  const schemas = record(record(document.components, "components").schemas, "schemas");
  const pairs: Array<[string, unknown]> = [
    ["CapabilityDocument", capabilityResponseSchema],
    ["Entity", entitySchema],
    ["EntityList", entityListSchema],
    ["Fault", faultSchema],
    ["FaultList", faultListSchema],
    ["DataResource", dataResourceSchema],
    ["DataResourceList", dataResourceListSchema],
    ["OperationDefinition", operationSchema],
    ["OperationList", operationListSchema],
    ["Execution", executionSchema],
    ["ErrorEnvelope", errorEnvelopeSchema],
  ];

  for (const [name, runtimeSchema] of pairs) {
    assert.deepEqual(
      normalizeSchema(document, schemas[name]),
      normalizeSchema(document, runtimeSchema),
      `${name} differs between OpenAPI and the Fastify runtime schema`,
    );
  }
});

test("formal PoC OpenAPI profile matches registered public routes and coverage", async () => {
  const [document, coverage] = await Promise.all([
    loadOpenApi(),
    loadCoverage(pathFromRoot("spec/coverage.yaml")),
  ]);
  assert.equal(document.openapi, "3.1.0");
  assert.equal(document["x-profile-status"], "experimental-functional-formal");
  assert.equal(document["x-functional-reference"], "ISO 17978-2:2026");
  assert.equal(document["x-reference-baseline"], "ISO 17978-3:2026");
  assert.equal(document["x-contract-authority"], "sovd-poc-project");
  assert.equal(document["x-normative-for-iso"], false);
  assert.equal(document["x-conformity-assessment"], "out-of-scope");
  assert.equal(document["x-iso-17978-conformance-claim"], "none");
  assertLocalReferencesResolve(document, document);

  const app = await buildServer({ config: testConfig(), coverage, logger: false });
  await app.ready();
  try {
    const documented: Array<{ id: string; method: string; path: string }> = [];
    const operationIds = new Set<string>();
    for (const [path, rawPathItem] of Object.entries(record(document.paths, "paths"))) {
      assert.equal(path.startsWith("/simulator"), false);
      assert.notEqual(path, "/healthz");
      assert.notEqual(path, "/readyz");
      const pathItem = record(rawPathItem, path);
      for (const [method, rawOperation] of Object.entries(pathItem)) {
        if (!httpMethods.has(method)) continue;
        const operation = record(rawOperation, `${method} ${path}`);
        assert.equal(typeof operation.operationId, "string");
        assert.ok(String(operation.operationId).length > 0);
        assert.equal(
          operationIds.has(String(operation.operationId)),
          false,
          `Duplicate operationId '${String(operation.operationId)}'`,
        );
        operationIds.add(String(operation.operationId));

        const placeholders = [...path.matchAll(/\{([^}]+)\}/g)]
          .map((match) => match[1])
          .sort();
        const parameters = pathParameters(document, pathItem, operation, path);
        const parameterNames = parameters.map((parameter) => {
          assert.equal(
            parameter.required,
            true,
            `${method.toUpperCase()} ${path} path parameter must be required`,
          );
          assert.equal(typeof parameter.name, "string");
          return String(parameter.name);
        });
        assert.equal(
          new Set(parameterNames).size,
          parameterNames.length,
          `${method.toUpperCase()} ${path} has duplicate path parameters`,
        );
        assert.deepEqual(
          parameterNames.sort(),
          placeholders,
          `${method.toUpperCase()} ${path} path parameters do not match templates`,
        );

        const responses = record(
          operation.responses,
          `${method.toUpperCase()} ${path}.responses`,
        );
        assert.ok(Object.hasOwn(responses, "401"), `${method.toUpperCase()} ${path}`);
        for (const [status, rawResponse] of Object.entries(responses)) {
          assert.match(status, /^(?:[1-5]\d{2}|default)$/);
          const response = dereference(document, rawResponse);
          assert.equal(typeof response.description, "string");
          if (status === "204") {
            assert.equal(response.content, undefined, "204 must not declare a body");
            continue;
          }
          const content = record(
            response.content,
            `${method.toUpperCase()} ${path}.${status}.content`,
          );
          const json = record(
            content["application/json"],
            `${method.toUpperCase()} ${path}.${status}.application/json`,
          );
          assert.ok(json.schema, `${method.toUpperCase()} ${path}.${status} needs schema`);
        }

        if (operation.operationId === "startOperation") {
          const accepted = dereference(document, responses["202"]);
          assert.ok(record(accepted.headers, "202.headers").Location);
        }
        assert.equal(
          app.hasRoute({
            method: method.toUpperCase() as HTTPMethods,
            url: fastifyPath(path),
          }),
          true,
          `${method.toUpperCase()} ${path} is documented but not registered`,
        );
        documented.push({
          id: String(operation.operationId),
          method: method.toUpperCase(),
          path: fastifyPath(path),
        });
      }
    }

    const advertised = coverage.operations
      .filter((operation) => operation.status === "simulated")
      .map((operation) => ({
        id: operation.id,
        method: operation.method ?? "",
        path: operation.path ?? "",
      }));
    assert.deepEqual(
      documented.sort((left, right) => left.id.localeCompare(right.id)),
      advertised.sort((left, right) => left.id.localeCompare(right.id)),
    );
  } finally {
    await app.close();
  }
});

test("formal PoC schemas accept examples and representative runtime responses", async () => {
  const document = await loadOpenApi();
  const schemas = record(record(document.components, "components").schemas, "schemas");
  for (const [name, rawSchema] of Object.entries(schemas)) {
    const schema = dereference(document, rawSchema);
    if (schema.example !== undefined) {
      assertSchema(document, schema.example, schema, `example:${name}`);
    }
  }

  const clock = new FakeClock();
  const app = await buildServer({
    config: testConfig(),
    clock,
    ids: new SequenceIdGenerator(),
    logger: false,
  });
  try {
    validateResponse(
      document,
      await app.inject({ method: "GET", url: "/capabilities", headers: authHeaders }),
      "/capabilities",
      "get",
      200,
    );
    validateResponse(
      document,
      await app.inject({ method: "GET", url: "/components", headers: authHeaders }),
      "/components",
      "get",
      200,
    );
    validateResponse(
      document,
      await app.inject({
        method: "GET",
        url: "/components/battery-ecu",
        headers: authHeaders,
      }),
      "/components/{componentId}",
      "get",
      200,
    );
    validateResponse(
      document,
      await app.inject({
        method: "GET",
        url: "/components/battery-ecu/faults",
        headers: authHeaders,
      }),
      "/components/{componentId}/faults",
      "get",
      200,
    );
    validateResponse(
      document,
      await app.inject({
        method: "GET",
        url: "/components/battery-ecu/faults/fault-p0a80",
        headers: authHeaders,
      }),
      "/components/{componentId}/faults/{faultId}",
      "get",
      200,
    );
    validateResponse(
      document,
      await app.inject({
        method: "GET",
        url: "/components/battery-ecu/data",
        headers: authHeaders,
      }),
      "/components/{componentId}/data",
      "get",
      200,
    );
    validateResponse(
      document,
      await app.inject({
        method: "GET",
        url: "/components/battery-ecu/data/state-of-charge",
        headers: authHeaders,
      }),
      "/components/{componentId}/data/{resourceId}",
      "get",
      200,
    );

    const writeSchema = record(
      record(
        record(
          record(
            operationAt(
              document,
              "/components/{componentId}/data/{resourceId}",
              "put",
            ).requestBody,
            "requestBody",
          ).content,
          "requestBody.content",
        )["application/json"],
        "application/json",
      ).schema,
      "request schema",
    );
    assertSchema(document, { value: 81 }, writeSchema, "write request");
    validateResponse(
      document,
      await app.inject({
        method: "PUT",
        url: "/components/battery-ecu/data/state-of-charge",
        headers: authHeaders,
        payload: { value: 81 },
      }),
      "/components/{componentId}/data/{resourceId}",
      "put",
      200,
    );
    validateResponse(
      document,
      await app.inject({
        method: "GET",
        url: "/components/central-hpc/operations",
        headers: authHeaders,
      }),
      "/components/{componentId}/operations",
      "get",
      200,
    );
    const started = await app.inject({
      method: "POST",
      url: "/components/central-hpc/operations/self-test/executions",
      headers: authHeaders,
    });
    validateResponse(
      document,
      started,
      "/components/{componentId}/operations/{operationId}/executions",
      "post",
      202,
    );
    assert.match(started.headers.location ?? "", /\/executions\/exec-0001$/);
    clock.advance(1_000);
    validateResponse(
      document,
      await app.inject({
        method: "GET",
        url: started.headers.location,
        headers: authHeaders,
      }),
      "/components/{componentId}/operations/{operationId}/executions/{executionId}",
      "get",
      200,
    );

    const unauthorized = await app.inject({ method: "GET", url: "/components" });
    validateResponse(document, unauthorized, "/components", "get", 401);

    validateResponse(
      document,
      await app.inject({
        method: "GET",
        url: "/components/not-configured",
        headers: authHeaders,
      }),
      "/components/{componentId}",
      "get",
      404,
    );

    validateResponse(
      document,
      await app.inject({
        method: "PUT",
        url: "/components/battery-ecu/data/state-of-charge",
        headers: authHeaders,
        payload: {},
      }),
      "/components/{componentId}/data/{resourceId}",
      "put",
      400,
    );

    const deletion = await app.inject({
      method: "DELETE",
      url: "/components/battery-ecu/faults/fault-p0a80",
      headers: authHeaders,
    });
    assert.equal(deletion.statusCode, 204);
    assert.equal(deletion.body, "");
  } finally {
    await app.close();
  }
});
