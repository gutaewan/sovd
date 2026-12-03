import type { FastifyInstance } from "fastify";
import type { DataAccess } from "../core/backend.ts";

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
    { schema: { params: componentParamsSchema } },
    async (request) => ({
      items: await data.listDataResources(request.params.componentId),
    }),
  );

  app.get<{ Params: DataParams }>(
    "/components/:componentId/data/:resourceId",
    { schema: { params: dataParamsSchema } },
    async (request) =>
      data.getDataResource(request.params.componentId, request.params.resourceId),
  );

  app.put<{ Params: DataParams; Body: WriteDataBody }>(
    "/components/:componentId/data/:resourceId",
    { schema: { params: dataParamsSchema, body: writeDataBodySchema } },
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

