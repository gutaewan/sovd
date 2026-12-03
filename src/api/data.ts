import type { FastifyInstance } from "fastify";
import type { DataAccess } from "../core/backend.ts";
import {
  dataResourceListSchema,
  dataResourceSchema,
  errorResponses,
} from "./schemas.ts";

interface ComponentParams {
  componentId: string;
}

interface DataParams extends ComponentParams {
  resourceId: string;
}

interface WriteDataBody {
  value: unknown;
}

const componentParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["componentId"],
  properties: {
    componentId: { type: "string", minLength: 1 },
  },
} as const;

const dataParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["componentId", "resourceId"],
  properties: {
    componentId: { type: "string", minLength: 1 },
    resourceId: { type: "string", minLength: 1 },
  },
} as const;

const writeDataBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["value"],
  properties: {
    value: {},
  },
} as const;

export function registerDataRoutes(app: FastifyInstance, data: DataAccess): void {
  app.get<{ Params: ComponentParams }>(
    "/components/:componentId/data",
    {
      schema: {
        params: componentParamsSchema,
        response: { 200: dataResourceListSchema, ...errorResponses },
      },
    },
    async (request) => ({
      items: await data.listDataResources(request.params.componentId),
    }),
  );

  app.get<{ Params: DataParams }>(
    "/components/:componentId/data/:resourceId",
    {
      schema: {
        params: dataParamsSchema,
        response: { 200: dataResourceSchema, ...errorResponses },
      },
    },
    async (request) =>
      data.getDataResource(request.params.componentId, request.params.resourceId),
  );

  app.put<{ Params: DataParams; Body: WriteDataBody }>(
    "/components/:componentId/data/:resourceId",
    {
      schema: {
        params: dataParamsSchema,
        body: writeDataBodySchema,
        response: { 200: dataResourceSchema, ...errorResponses },
      },
    },
    async (request) => {
      const resource = await data.writeDataResource(
        request.params.componentId,
        request.params.resourceId,
        request.body.value,
      );
      request.log.info(
        {
          componentId: request.params.componentId,
          resourceId: request.params.resourceId,
        },
        "Data resource written",
      );
      return resource;
    },
  );
}

