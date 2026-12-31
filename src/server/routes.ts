import { ByteSize, Context, Effect, Layer, Option, Schema, Stream } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { type NumberedEvent, type Refused, Runs } from "./runs.ts";

const StartRun = Schema.Struct({
  goal: Schema.Trim.check(Schema.isMinLength(3), Schema.isMaxLength(500)),
});

const problem = (status: number, message: string) =>
  HttpServerResponse.jsonUnsafe({ error: message }, { status });

const REFUSALS: Record<Refused["reason"], readonly [number, string]> = {
  busy: [409, "The agent is busy with another goal. Try again in a minute."],
  visitor: [429, "You have used your runs for today. Try again tomorrow."],
  watchers: [429, "Too many people are watching this run."],
  budget: [429, "The demo has used its budget for today. Try again tomorrow."],
};

const refuse = ({ reason }: Refused) => Effect.succeed(problem(...REFUSALS[reason]));

/**
 * True behind Cloudflare, as on Render. It always sets "cf-connecting-ip" itself, while the first
 * address in "x-forwarded-for" can be made up. Anywhere else a visitor could make up both.
 */
export const BehindCloudflare = Context.Reference<boolean>("browser-agent/BehindCloudflare", {
  defaultValue: () => false,
});

const visitorOf = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  const named = (yield* BehindCloudflare) ? request.headers["cf-connecting-ip"] : undefined;
  return named ?? Option.getOrElse(request.remoteAddress, () => "unknown");
});

const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

const start = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  // At home, a web page could point its own name at this server and spend the owner's money.
  if (!(yield* BehindCloudflare) && !LOCAL_HOST.test(request.headers.host ?? "")) {
    return problem(403, "Open this page as localhost.");
  }
  // Browsers let another site send this type only after asking us, and we never agree.
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    return problem(415, "Send the goal as JSON.");
  }
  const { goal } = yield* HttpServerRequest.schemaBodyJson(StartRun).pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(10_000)),
  );
  const id = yield* (yield* Runs).start(goal, yield* visitorOf(request));
  return HttpServerResponse.jsonUnsafe({ id }, { status: 201 });
}).pipe(
  Effect.catchTag("Refused", refuse),
  Effect.catchTag(["SchemaError", "HttpServerError"], () =>
    Effect.succeed(problem(400, "A goal has 3 to 500 characters.")),
  ),
);

const runId = Effect.map(HttpRouter.params, ({ id }) => id ?? "");
const notFound = () => Effect.succeed(problem(404, "This run is not known any more."));

const toMessage = ({ number, event }: NumberedEvent) =>
  `id: ${number}\ndata: ${JSON.stringify(event)}\n\n`;

const watch = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  // A browser that reconnects names the last event it got.
  const last = Number.parseInt(request.headers["last-event-id"] ?? "", 10);
  const events = yield* (yield* Runs).watch(yield* runId, last >= 0 ? last : -1);
  // This answer stops a browser from connecting again.
  if (Option.isNone(events)) return HttpServerResponse.empty();
  // The comments keep proxies from closing a quiet connection, and show us when a visitor is gone.
  const alive = Stream.map(Stream.tick("15 seconds"), () => ": alive\n\n");
  return HttpServerResponse.stream(
    events.value.pipe(
      Stream.map(toMessage),
      Stream.merge(alive, { haltStrategy: "left" }),
      Stream.encodeText,
    ),
    {
      contentType: "text/event-stream",
      headers: { "cache-control": "no-store", "x-accel-buffering": "no" },
    },
  );
}).pipe(Effect.catchTag("NotFound", notFound), Effect.catchTag("Refused", refuse));

const cancel = Effect.gen(function* () {
  yield* (yield* Runs).cancel(yield* runId);
  return HttpServerResponse.empty();
}).pipe(Effect.catchTag("NotFound", notFound));

export const routes = Layer.mergeAll(
  HttpRouter.add("GET", "/health", HttpServerResponse.text("ok")),
  HttpRouter.add("POST", "/api/runs", start),
  HttpRouter.add("GET", "/api/runs/:id/events", watch),
  HttpRouter.add("DELETE", "/api/runs/:id", cancel),
);
