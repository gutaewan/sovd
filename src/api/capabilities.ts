import type { FastifyInstance } from "fastify";
import type { CoverageDocument } from "./coverage.ts";
import { capabilityResponseSchema, errorResponses } from "./schemas.ts";

export function registerCapabilityRoutes(
  app: FastifyInstance,
  coverage: CoverageDocument,
): void {
  app.get(
    "/capabilities",
    {
      schema: {
        response: { 200: capabilityResponseSchema, ...errorResponses },
      },
    },
    async () => ({
      profile: coverage.profile,
      baseline: coverage.baseline,
      items: coverage.operations
        .filter((operation) => operation.status === "simulated")
        .map(({ id, method, path, status }) => ({ id, method, path, status })),
    }),
  );
}

