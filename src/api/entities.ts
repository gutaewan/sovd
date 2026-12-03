import type { FastifyInstance } from "fastify";
import type { EntityCatalog } from "../core/backend.ts";
import { entityListSchema, entitySchema, errorResponses } from "./schemas.ts";

interface ComponentParams {
  componentId: string;
}

const componentParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["componentId"],
  properties: {
    componentId: { type: "string", minLength: 1 },
  },
} as const;

export function registerEntityRoutes(app: FastifyInstance, entities: EntityCatalog): void {
  app.get(
    "/components",
    {
      schema: {
        response: { 200: entityListSchema, ...errorResponses },
      },
    },
    async () => ({ items: await entities.listEntities() }),
  );

  app.get<{ Params: ComponentParams }>(
    "/components/:componentId",
    {
      schema: {
        params: componentParamsSchema,
        response: { 200: entitySchema, ...errorResponses },
      },
    },
    async (request) => entities.getEntity(request.params.componentId),
  );
}

