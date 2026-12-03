import type { FastifyInstance } from "fastify";
import type { CoverageDocument } from "./coverage.ts";

export function registerCapabilityRoutes(
  app: FastifyInstance,
  coverage: CoverageDocument,
): void {
  app.get("/capabilities", async () => ({
    profile: coverage.profile,
    baseline: coverage.baseline,
    items: coverage.operations
      .filter((operation) => operation.status === "simulated")
      .map(({ id, method, path, status }) => ({ id, method, path, status })),
  }));
}

