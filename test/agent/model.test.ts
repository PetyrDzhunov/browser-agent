import type { RequestListener } from "node:http";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Redacted } from "effect";
import { vi } from "vitest";
import { Model } from "../../src/agent/model.ts";
import { testServer } from "../support/servers.ts";

const ask = Effect.fnUntraced(function* (handler: RequestListener) {
  const server = yield* testServer(handler);
  vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${server.port}`);
  const options = { apiKey: Redacted.make("test-key"), model: "claude-haiku-5-5" };
  return Model.pipe(
    Effect.flatMap((model) =>
      model.reply({ max_tokens: 10, messages: [{ role: "user", content: "Hi" }] }),
    ),
    Effect.provide(Model.layer(options)),
  );
});

it.live("asks the configured model with the key", () =>
  Effect.gen(function* () {
    let body = "";
    let key: unknown;
    const reply = yield* ask(async (request, response) => {
      key = request.headers.authorization;
      for await (const part of request) body += part;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ type: "message", content: [], stop_reason: "end_turn" }));
    });
    expect((yield* reply).stop_reason).toBe("end_turn");
    expect(JSON.parse(body)).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 10 });
    expect(key).toBe("Bearer test-key");
  }),
);

it.live("explains a refused key without details", () =>
  Effect.gen(function* () {
    const reply = yield* ask((_, response) => {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ type: "error", error: { type: "x", message: "detail" } }));
    });
    expect(yield* Effect.flip(reply)).toMatchObject({
      message: "Claude refused the API key.",
      free: true,
    });
  }),
);

it.live("asks again when Claude is overloaded", () =>
  Effect.gen(function* () {
    let calls = 0;
    const reply = yield* ask((_, response) => {
      calls += 1;
      response.statusCode = calls === 1 ? 429 : 200;
      response.setHeader("retry-after", "2");
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ type: "message", content: [], stop_reason: "end_turn" }));
    });
    const started = Date.now();
    expect((yield* reply).stop_reason).toBe("end_turn");
    expect(calls).toBe(2);
    expect(Date.now() - started).toBeGreaterThan(1900);
  }),
);

it.live("gives up at once when Claude asks for a long wait", () =>
  Effect.gen(function* () {
    let calls = 0;
    const reply = yield* ask((_, response) => {
      calls += 1;
      response.writeHead(429, { "content-type": "application/json", "retry-after": "180" });
      response.end("{}");
    });
    expect((yield* Effect.flip(reply)).message).toContain("Claude is busy");
    expect(calls).toBe(1);
  }),
);

it.live("does not call a broken connection free", () =>
  Effect.gen(function* () {
    const reply = yield* ask((request) => request.socket.destroy());
    expect(yield* Effect.flip(reply)).toMatchObject({ free: false });
  }),
);

it.live("stops a paid request when the run is stopped", () =>
  Effect.gen(function* () {
    const seen = { started: false, closed: false };
    const reply = yield* ask((request) => {
      seen.started = true;
      request.socket.on("close", () => {
        seen.closed = true;
      });
    });
    const fiber = yield* Effect.forkChild(reply);
    yield* Effect.promise(() => vi.waitFor(() => expect(seen.started).toBe(true)));
    expect(seen.closed).toBe(false);
    yield* Fiber.interrupt(fiber);
    yield* Effect.promise(() => vi.waitFor(() => expect(seen.closed).toBe(true)));
  }),
);
