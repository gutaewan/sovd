import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import type {
  FaultInjection,
  SimulatorControl,
  SimulatorEventType,
  SubscriptionFilter,
} from "../backends/simulator/control.ts";
import type { ScenarioBehavior } from "../backends/simulator/scenario-loader.ts";

interface ComponentParams {
  componentId: string;
}

interface FaultParams extends ComponentParams {
  faultId: string;
}

interface DataParams extends ComponentParams {
  resourceId: string;
}

interface SubscriptionParams {
  subscriptionId: string;
}

interface HistoryQuery {
  limit?: number;
}

interface SubscriptionEventsQuery {
  afterSequence?: number;
  limit?: number;
}

interface BehaviorBody {
  behavior: ScenarioBehavior;
}

interface FaultBody extends Omit<FaultInjection, "status"> {
  status?: FaultInjection["status"];
}

interface DataBody {
  value: unknown;
}

type SubscriptionBody = SubscriptionFilter;

const componentParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["componentId"],
  properties: { componentId: { type: "string", minLength: 1 } },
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

const dataParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["componentId", "resourceId"],
  properties: {
    componentId: { type: "string", minLength: 1 },
    resourceId: { type: "string", minLength: 1 },
  },
} as const;

const subscriptionParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["subscriptionId"],
  properties: { subscriptionId: { type: "string", minLength: 1 } },
} as const;

const historyQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    limit: { type: "integer", minimum: 1, maximum: 240, default: 120 },
  },
} as const;

const subscriptionEventsQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    afterSequence: { type: "integer", minimum: 0 },
    limit: { type: "integer", minimum: 1, maximum: 240, default: 100 },
  },
} as const;

const behaviorBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["behavior"],
  properties: { behavior: { enum: ["online", "offline", "timeout"] } },
} as const;

const faultBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["code", "name", "severity"],
  properties: {
    code: { type: "string", minLength: 1, maxLength: 64 },
    name: { type: "string", minLength: 1, maxLength: 200 },
    severity: { enum: ["info", "warning", "critical"] },
    status: { enum: ["active", "stored"] },
  },
} as const;

const dataBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["value"],
  properties: { value: {} },
} as const;

const simulatorEventTypes = [
  "data.sample",
  "fault.activated",
  "fault.cleared",
] satisfies SimulatorEventType[];

const subscriptionBodySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    componentIds: {
      type: "array",
      uniqueItems: true,
      maxItems: 64,
      items: { type: "string", minLength: 1 },
    },
    resourceIds: {
      type: "array",
      uniqueItems: true,
      maxItems: 128,
      items: { type: "string", minLength: 1 },
    },
    eventTypes: {
      type: "array",
      uniqueItems: true,
      maxItems: simulatorEventTypes.length,
      items: { enum: simulatorEventTypes },
    },
  },
} as const;

function noStore(reply: FastifyReply): void {
  void reply.header("cache-control", "no-store");
}

function staticHeaders(reply: FastifyReply): void {
  void reply
    .header("cache-control", "no-store")
    .header("x-content-type-options", "nosniff")
    .header("referrer-policy", "no-referrer")
    .header(
      "content-security-policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
}

export function registerSimulatorControlRoutes(
  app: FastifyInstance,
  control: SimulatorControl,
): void {
  app.get("/simulator/api/state", async (_request, reply) => {
    noStore(reply);
    return control.snapshot();
  });

  app.post("/simulator/api/reset", async (request, reply) => {
    noStore(reply);
    const snapshot = control.reset();
    request.log.info({ revision: snapshot.revision }, "Simulator reset");
    return snapshot;
  });

  app.put<{ Params: ComponentParams; Body: BehaviorBody }>(
    "/simulator/api/components/:componentId/behavior",
    { schema: { params: componentParamsSchema, body: behaviorBodySchema } },
    async (request, reply) => {
      noStore(reply);
      const snapshot = control.setBehavior(
        request.params.componentId,
        request.body.behavior,
      );
      request.log.info(
        { componentId: request.params.componentId, behavior: request.body.behavior },
        "Simulator behavior changed",
      );
      return snapshot;
    },
  );

  app.post<{ Params: ComponentParams; Body: FaultBody }>(
    "/simulator/api/components/:componentId/faults",
    { schema: { params: componentParamsSchema, body: faultBodySchema } },
    async (request, reply) => {
      noStore(reply);
      const snapshot = control.injectFault(request.params.componentId, {
        code: request.body.code,
        name: request.body.name,
        severity: request.body.severity,
        status: request.body.status ?? "active",
      });
      request.log.info(
        { componentId: request.params.componentId, code: request.body.code },
        "Simulator fault injected",
      );
      return reply.code(201).send(snapshot);
    },
  );

  app.delete<{ Params: FaultParams }>(
    "/simulator/api/components/:componentId/faults/:faultId",
    { schema: { params: faultParamsSchema } },
    async (request, reply) => {
      noStore(reply);
      const snapshot = control.removeFault(
        request.params.componentId,
        request.params.faultId,
      );
      request.log.info(
        { componentId: request.params.componentId, faultId: request.params.faultId },
        "Simulator fault removed",
      );
      return snapshot;
    },
  );

  app.put<{ Params: DataParams; Body: DataBody }>(
    "/simulator/api/components/:componentId/data/:resourceId",
    { schema: { params: dataParamsSchema, body: dataBodySchema } },
    async (request, reply) => {
      noStore(reply);
      const snapshot = control.overrideData(
        request.params.componentId,
        request.params.resourceId,
        request.body.value,
      );
      request.log.info(
        {
          componentId: request.params.componentId,
          resourceId: request.params.resourceId,
        },
        "Simulator data overridden",
      );
      return snapshot;
    },
  );

  app.get<{ Params: DataParams; Querystring: HistoryQuery }>(
    "/simulator/api/components/:componentId/data/:resourceId/history",
    { schema: { params: dataParamsSchema, querystring: historyQuerySchema } },
    async (request, reply) => {
      noStore(reply);
      return control.history(
        request.params.componentId,
        request.params.resourceId,
        request.query.limit,
      );
    },
  );

  app.post<{ Body: SubscriptionBody }>(
    "/simulator/api/subscriptions",
    { schema: { body: subscriptionBodySchema } },
    async (request, reply) => {
      noStore(reply);
      const subscription = control.createSubscription(request.body);
      request.log.info(
        { subscriptionId: subscription.id, filter: subscription.filter },
        "Simulator subscription created",
      );
      return reply.code(201).send(subscription);
    },
  );

  app.get<{
    Params: SubscriptionParams;
    Querystring: SubscriptionEventsQuery;
  }>(
    "/simulator/api/subscriptions/:subscriptionId/events",
    {
      schema: {
        params: subscriptionParamsSchema,
        querystring: subscriptionEventsQuerySchema,
      },
    },
    async (request, reply) => {
      noStore(reply);
      return control.readSubscription(
        request.params.subscriptionId,
        request.query.afterSequence,
        request.query.limit,
      );
    },
  );

  app.delete<{ Params: SubscriptionParams }>(
    "/simulator/api/subscriptions/:subscriptionId",
    { schema: { params: subscriptionParamsSchema } },
    async (request, reply) => {
      noStore(reply);
      control.deleteSubscription(request.params.subscriptionId);
      request.log.info(
        { subscriptionId: request.params.subscriptionId },
        "Simulator subscription deleted",
      );
      return reply.code(204).send();
    },
  );
}

export function registerSimulatorStaticRoutes(
  app: FastifyInstance,
  assetsRoot: string = resolve(process.cwd(), "public/simulator"),
): void {
  const serve = (fileName: string, contentType: string) =>
    async (_request: unknown, reply: FastifyReply) => {
      staticHeaders(reply);
      const body = await readFile(resolve(assetsRoot, fileName));
      return reply.type(contentType).send(body);
    };

  app.get("/simulator", serve("index.html", "text/html; charset=utf-8"));
  app.get("/simulator/", serve("index.html", "text/html; charset=utf-8"));
  app.get("/simulator/styles.css", serve("styles.css", "text/css; charset=utf-8"));
  app.get(
    "/simulator/app.js",
    serve("app.js", "text/javascript; charset=utf-8"),
  );
}

