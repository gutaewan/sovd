import { randomUUID } from "node:crypto";
import type { IdGenerator } from "../core/runtime.ts";

export const uuidGenerator: IdGenerator = {
  next: (prefix: string) => `${prefix}-${randomUUID()}`,
};

