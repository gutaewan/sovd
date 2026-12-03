import type { FastifyInstance } from "fastify";
import type { OperationService } from "../core/operation-service.ts";
import {
  errorResponses,
  executionSchema,
  operationListSchema,
} from "./schemas.ts";

interface ComponentParams {
  componentId: string;
}

interface OperationParams extends ComponentParams {
  operationId: string;
}

interface ExecutionParams extends OperationParams {
  executionId: string;
}

const componentParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["componentId"],
  properties: {
    componentId: { type: "string", minLength: 1 },
  },
} as const;

const operationParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["componentId", "operationId"],
  properties: {
    componentId: { type: "string", minLength: 1 },
    operationId: { type: "string", minLength: 1 },
  },
} as const;

const executionParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["componentId", "operationId", "executionId"],
  properties: {
    componentId: { type: "string", minLength: 1 },
    operationId: { type: "string", minLength: 1 },
    executionId: { type: "string", minLength: 1 },
  },
} as const;

export function registerOperationRoutes(
  app: FastifyInstance,
  operations: OperationService,
): void {
  app.get<{ Params: ComponentParams }>(
    "/components/:componentId/operations",
    {
      schema: {
        params: componentParamsSchema,
        response: { 200: operationListSchema, ...errorResponses },
      },
    },
    async (request) => ({ items: await operations.list(request.params.componentId) }),
  );

  app.post<{ Params: OperationParams }>(
    "/components/:componentId/operations/:operationId/executions",
    {
      schema: {
        params: operationParamsSchema,
        response: { 202: executionSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      const { componentId, operationId } = request.params;
      const execution = await operations.start(componentId, operationId);
      const location = `/components/${encodeURIComponent(componentId)}/operations/${encodeURIComponent(operationId)}/executions/${encodeURIComponent(execution.id)}`;
      request.log.info(
        { componentId, operationId, executionId: execution.id },
        "Operation started",
      );
      return reply.code(202).header("location", location).send(execution);
    },
  );

  app.get<{ Params: ExecutionParams }>(
    "/components/:componentId/operations/:operationId/executions/:executionId",
    {
      schema: {
        params: executionParamsSchema,
        response: { 200: executionSchema, ...errorResponses },
      },
    },
    async (request) => {
      const { componentId, operationId, executionId } = request.params;
      return operations.get(componentId, operationId, executionId);
    },
  );
}

