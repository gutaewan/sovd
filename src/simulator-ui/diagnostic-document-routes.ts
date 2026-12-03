import type { FastifyInstance, FastifyReply } from "fastify";
import type {
  DiagnosticDocumentKind,
  DiagnosticDocumentWorkspace,
} from "../backends/odx-otx/document-workspace.ts";

interface DocumentParams {
  kind: DiagnosticDocumentKind;
}

interface ValidateBody {
  source: string;
}

interface SaveBody extends ValidateBody {
  expectedSha256: string;
}

const documentParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind"],
  properties: { kind: { enum: ["odx", "otx"] } },
} as const;

const validateBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["source"],
  properties: { source: { type: "string", minLength: 1 } },
} as const;

const saveBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["source", "expectedSha256"],
  properties: {
    source: { type: "string", minLength: 1 },
    expectedSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
  },
} as const;

function noStore(reply: FastifyReply): void {
  void reply.header("cache-control", "no-store");
}

export function registerDiagnosticDocumentRoutes(
  app: FastifyInstance,
  workspace: DiagnosticDocumentWorkspace,
): void {
  app.get("/simulator/api/diagnostic-documents", async (_request, reply) => {
    noStore(reply);
    return { items: await workspace.list() };
  });

  app.get<{ Params: DocumentParams }>(
    "/simulator/api/diagnostic-documents/:kind",
    { schema: { params: documentParamsSchema } },
    async (request, reply) => {
      noStore(reply);
      return workspace.read(request.params.kind);
    },
  );

  app.post<{ Params: DocumentParams; Body: ValidateBody }>(
    "/simulator/api/diagnostic-documents/:kind/validate",
    { schema: { params: documentParamsSchema, body: validateBodySchema } },
    async (request, reply) => {
      noStore(reply);
      return workspace.validate(request.params.kind, request.body.source);
    },
  );

  app.put<{ Params: DocumentParams; Body: SaveBody }>(
    "/simulator/api/diagnostic-documents/:kind",
    { schema: { params: documentParamsSchema, body: saveBodySchema } },
    async (request, reply) => {
      noStore(reply);
      const saved = await workspace.save(
        request.params.kind,
        request.body.source,
        request.body.expectedSha256,
      );
      request.log.info(
        {
          kind: saved.kind,
          fileName: saved.fileName,
          sha256: saved.sha256,
          requiresRestart: saved.requiresRestart,
        },
        "Diagnostic definition document saved",
      );
      return saved;
    },
  );
}
