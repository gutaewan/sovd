import type { FastifyInstance } from "fastify";
import type { FaultAccess } from "../core/backend.ts";

interface ComponentParams {
  componentId: string;
}

interface FaultParams extends ComponentParams {
  faultId: string;
}

const componentParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["componentId"],
  properties: {
    componentId: { type: "string", minLength: 1 },
  },
} as const;

const faultParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["componentId", "faultId"],
  properties: {
    componentId: { type: "string", minLength: 1 },
    faultId: { type: "string", minLength: 1 },
  },
} as const;

export function registerFaultRoutes(app: FastifyInstance, faults: FaultAccess): void {
  app.get<{ Params: ComponentParams }>(
    "/components/:componentId/faults",
    { schema: { params: componentParamsSchema } },
    async (request) => ({ items: await faults.listFaults(request.params.componentId) }),
  );

  app.get<{ Params: FaultParams }>(
    "/components/:componentId/faults/:faultId",
    { schema: { params: faultParamsSchema } },
    async (request) => faults.getFault(request.params.componentId, request.params.faultId),
  );

  app.delete<{ Params: FaultParams }>(
    "/components/:componentId/faults/:faultId",
    { schema: { params: faultParamsSchema } },
    async (request, reply) => {
      await faults.deleteFault(request.params.componentId, request.params.faultId);
      request.log.info(
        { componentId: request.params.componentId, faultId: request.params.faultId },
        "Fault deleted",
      );
      return reply.code(204).send();
    },
  );
}

