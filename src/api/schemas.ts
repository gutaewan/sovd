const identifier = { type: "string", minLength: 1 } as const;

export const entitySchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "type", "name", "availability", "capabilities"],
  properties: {
    id: identifier,
    type: { type: "string", const: "component" },
    name: { type: "string", minLength: 1 },
    availability: { type: "string", enum: ["online", "offline"] },
    capabilities: {
      type: "array",
      uniqueItems: true,
      items: { type: "string", enum: ["faults", "data", "operations"] },
    },
  },
} as const;

export const faultSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "code", "name", "severity", "status"],
  properties: {
    id: identifier,
    code: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    severity: { type: "string", enum: ["info", "warning", "critical"] },
    status: { type: "string", enum: ["active", "stored"] },
  },
} as const;

export const dataResourceSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "id",
    "name",
    "value",
    "writable",
    "timestamp",
    "quality",
    "sequence",
  ],
  properties: {
    id: identifier,
    name: { type: "string", minLength: 1 },
    value: {},
    unit: { type: "string", minLength: 1 },
    writable: { type: "boolean" },
    timestamp: { type: "string", format: "date-time" },
    quality: { type: "string", enum: ["good", "uncertain", "bad"] },
    sequence: { type: "integer", minimum: 0 },
  },
} as const;

export const operationSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "name"],
  properties: {
    id: identifier,
    name: { type: "string", minLength: 1 },
  },
} as const;

export const executionSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "entityId", "operationId", "state", "startedAt"],
  properties: {
    id: identifier,
    entityId: identifier,
    operationId: identifier,
    state: { type: "string", enum: ["running", "succeeded", "failed"] },
    startedAt: { type: "string", format: "date-time" },
    completedAt: { type: "string", format: "date-time" },
    result: {},
    error: {
      type: "object",
      additionalProperties: false,
      required: ["code", "message"],
      properties: {
        code: { type: "string", minLength: 1 },
        message: { type: "string", minLength: 1 },
      },
    },
  },
} as const;

export const errorEnvelopeSchema = {
  type: "object",
  additionalProperties: false,
  required: ["error"],
  properties: {
    error: {
      type: "object",
      additionalProperties: false,
      required: ["code", "message", "requestId"],
      properties: {
        code: { type: "string", minLength: 1 },
        message: { type: "string", minLength: 1 },
        requestId: { type: "string", minLength: 1 },
      },
    },
  },
} as const;

export const capabilityResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["profile", "baseline", "items"],
  properties: {
    profile: { type: "string", const: "sovd-poc" },
    baseline: { type: "string", minLength: 1 },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "method", "path", "status"],
        properties: {
          id: identifier,
          method: {
            type: "string",
            enum: ["GET", "POST", "PUT", "DELETE"],
          },
          path: { type: "string", minLength: 1 },
          status: { type: "string", const: "simulated" },
        },
      },
    },
  },
} as const;

export const entityListSchema = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: { items: { type: "array", items: entitySchema } },
} as const;

export const faultListSchema = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: { items: { type: "array", items: faultSchema } },
} as const;

export const dataResourceListSchema = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: { items: { type: "array", items: dataResourceSchema } },
} as const;

export const operationListSchema = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: { items: { type: "array", items: operationSchema } },
} as const;

export const errorResponses = {
  "4xx": errorEnvelopeSchema,
  "5xx": errorEnvelopeSchema,
} as const;
