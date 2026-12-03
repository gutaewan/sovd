import { timingSafeEqual } from "node:crypto";
import type { preHandlerHookHandler } from "fastify";
import type { AuthMode } from "./config.ts";

function secureEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return timingSafeEqual(leftBuffer, rightBuffer);
}

export function createAuthHook(mode: AuthMode, token: string): preHandlerHookHandler {
  return async (request, reply) => {
    if (mode === "off") {
      return;
    }

    const authorization = request.headers.authorization ?? "";
    const expected = `Bearer ${token}`;
    if (!secureEqual(authorization, expected)) {
      await reply
        .code(401)
        .header("www-authenticate", "Bearer")
        .send({
          error: {
            code: "unauthorized",
            message: "A valid development bearer token is required",
            requestId: request.id,
          },
        });
    }
  };
}

