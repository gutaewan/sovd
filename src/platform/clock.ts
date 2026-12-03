import type { Clock } from "../core/runtime.ts";

export const systemClock: Clock = {
  now: () => new Date(),
};

