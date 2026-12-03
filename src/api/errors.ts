import type { FastifyError, FastifyInstance } from "fastify";
import { BackendError, type BackendErrorCode } from "../core/backend.ts";

const statusByCode: Record<BackendErrorCode, number> = {
  not_found: 404,
  invalid_argument: 400,
  not_supported: 501,
  conflict: 409,
  offline: 503,
  timeout: 504,
};

export function installErrorHandler(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    void reply.code(404).send({
      error: {
        code: "not_found",
        message: `Route ${request.method} ${request.url} was not found`,
        requestId: request.id,
      },
    });
  });

  app.setErrorHandler((error: FastifyError | BackendError, request, reply) => {
    if (error instanceof BackendError) {
      void reply.code(statusByCode[error.code]).send({
        error: {
          code: error.code,
          message: error.message,
          requestId: request.id,
        },
      });
      return;
    }

    if (error.validation) {
      void reply.code(400).send({
        error: {
          code: "invalid_argument",
          message: error.message,
          requestId: request.id,
        },
      });
      return;
    }

    const statusCode = error.statusCode;
    if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
      const code =
        statusCode === 404
          ? "not_found"
          : statusCode === 415
            ? "unsupported_media_type"
            : "invalid_request";
      void reply.code(statusCode).send({
        error: {
          code,
          message: error.message,
          requestId: request.id,
        },
      });
      return;
    }

    request.log.error({ err: error }, "Unhandled request error");
    void reply.code(500).send({
      error: {
        code: "internal_error",
        message: "The server could not process the request",
        requestId: request.id,
      },
    });
  });
}

