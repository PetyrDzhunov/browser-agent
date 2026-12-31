import { request } from "node:http";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import { HttpClient, HttpClientRequest, HttpServer } from "effect/http";
import type { RunEvent } from "../../src/agent/events.ts";
import { browse, finish, tools } from "../support/model.ts";
import { server } from "../support/server.ts";
import { html, testServer } from "../support/servers.ts";

const waiting = tools(browse("wait", { duration: 30 }));

const post = Effect.fnUntraced(function* (
  body: string,
  type = "application/json",
  headers: Record<string, string> = {},
) {
  const request = HttpClientRequest.post("/api/runs", { headers }).pipe(
    HttpClientRequest.bodyText(body, type),
  );
  const response = yield* HttpClient.execute(request);
  return { status: response.status, body: (yield* response.json) as { id: string; error: string } };
});

const begin = Effect.map(
  post(JSON.stringify({ goal: "What does it cost?" })),
  ({ body }) => body.id,
);

/** The events of a run until the stream ends, or until there are enough. */
const watch = Effect.fnUntraced(function* (id: string, options: { last?: number; take?: number }) {
  const headers = options.last === undefined ? {} : { "last-event-id": String(options.last) };
  const response = yield* HttpClient.get(`/api/runs/${id}/events`, { headers });
  const lines = yield* response.stream.pipe(
    Stream.decodeText,
    Stream.splitLines,
    Stream.filter((line) => line.startsWith("data: ") || line.startsWith("id: ")),
    Stream.take(options.take === undefined ? Number.POSITIVE_INFINITY : options.take * 2),
    Stream.runCollect,
  );
  const values = (prefix: string) =>
    lines.flatMap((line) => (line.startsWith(prefix) ? [line.slice(prefix.length)] : []));
  return {
    numbers: values("id: ").map(Number),
    events: values("data: ").map((text) => JSON.parse(text) as RunEvent),
  };
});

// One retry for the reason given in browser.test.ts.
describe("the server", { retry: 1 }, () => {
  it.live("streams a run, and the missed steps after a reconnect", () =>
    Effect.gen(function* () {
      const id = yield* begin;
      const all = yield* watch(id, {});
      expect(all.numbers).toEqual([0, 1]);
      expect(all.events).toMatchObject([
        { type: "action", text: "list tabs", ok: true },
        { type: "ended", outcome: { status: "not_possible", answer: "No." } },
      ]);
      expect(yield* watch(id, { last: 0 })).toEqual({ numbers: [1], events: [all.events[1]] });
      for (const last of ["1", "999999999"]) {
        const headers = { "last-event-id": last };
        const response = yield* HttpClient.get(`/api/runs/${id}/events`, { headers });
        expect(response.status).toBe(204);
      }
    }).pipe(Effect.provide(server([tools(browse("list_tabs")), finish("not_possible", "No.")]))),
  );

  it.live("does one run at a time, and frees the place after a cancel", () =>
    Effect.gen(function* () {
      const id = yield* begin;
      const busy = yield* post(JSON.stringify({ goal: "Another goal" }));
      expect(busy).toMatchObject({ status: 409, body: { error: expect.stringContaining("busy") } });
      expect((yield* HttpClient.del(`/api/runs/${id}`)).status).toBe(204);
      const { events } = yield* watch(id, {});
      expect(events.at(-1)).toMatchObject({ type: "ended", outcome: { status: "cancelled" } });
      yield* Effect.sleep("200 millis");
      expect((yield* post(JSON.stringify({ goal: "Another goal" }))).status).toBe(201);
      // The refused run cost neither a place nor money.
    }).pipe(Effect.provide(server([waiting], { runsPerDay: 2, dollarsPerDay: 2 }))),
  );

  it.live("stops a run when its last watcher has left", () =>
    Effect.gen(function* () {
      const id = yield* begin;
      expect((yield* watch(id, { take: 1 })).numbers).toEqual([0]);
      yield* Effect.sleep("3 seconds");
      const { events } = yield* watch(id, {});
      expect(events.at(-1)).toMatchObject({ type: "ended", outcome: { status: "cancelled" } });
    }).pipe(
      Effect.provide(server([tools(browse("list_tabs")), waiting], { leaveAfter: "1 second" })),
    ),
  );

  it.live("ends a stream with nothing left to send, and allows few watchers", () =>
    Effect.gen(function* () {
      const id = yield* begin;
      const watchers = yield* Effect.forEach([1, 2, 3, 4, 5], () =>
        Effect.forkChild(watch(id, { last: 1000 })),
      );
      yield* Effect.sleep("1 second");
      expect((yield* HttpClient.get(`/api/runs/${id}/events`)).status).toBe(429);
      yield* HttpClient.del(`/api/runs/${id}`);
      for (const watcher of watchers) expect((yield* Fiber.join(watcher)).events).toEqual([]);
    }).pipe(Effect.provide(server([waiting]))),
  );

  it.live("goes on while somebody watches", () =>
    Effect.gen(function* () {
      const { events } = yield* watch(yield* begin, {});
      expect(events.at(-1)).toMatchObject({ outcome: { status: "not_possible" } });
    }).pipe(
      Effect.provide(
        server([tools(browse("wait", { duration: 4 })), finish("not_possible", "No.")], {
          leaveAfter: "1 second",
        }),
      ),
    ),
  );

  it.live("keeps only the newest screenshot, without changing the numbers", () =>
    Effect.gen(function* () {
      const site = yield* testServer(html("<h1>Hello</h1>"));
      const open = tools(browse("navigate", { url: `http://127.0.0.1:${site.port}/` }));
      yield* Effect.gen(function* () {
        const id = yield* begin;
        yield* watch(id, {});
        const { numbers, events } = yield* watch(id, {});
        expect(numbers).toEqual([0, 2, 3, 4]);
        expect(events.map(({ type }) => type)).toEqual(["action", "action", "screen", "ended"]);
        expect((yield* watch(id, { last: 1 })).numbers).toEqual([2, 3, 4]);
      }).pipe(
        Effect.provide(
          server([open, open, finish("not_possible", "No.")], {
            proxy: { allow: (_, port) => port === site.port },
          }),
        ),
      );
    }),
  );

  it.live("remembers the last five runs", () =>
    Effect.gen(function* () {
      const ids: string[] = [];
      for (let run = 0; run < 6; run += 1) {
        ids.push(yield* begin);
        yield* watch(ids.at(-1) ?? "", {});
        yield* Effect.sleep("200 millis");
      }
      expect((yield* HttpClient.get(`/api/runs/${ids[0]}/events`)).status).toBe(404);
      expect((yield* watch(ids[1] ?? "", {})).events).toMatchObject([{ type: "ended" }]);
    }).pipe(Effect.provide(server([finish("not_possible", "No.")]))),
  );

  it.live("limits the runs of each visitor and the money of a day", () =>
    Effect.gen(function* () {
      const goal = JSON.stringify({ goal: "What does it cost?" });
      const from = Effect.fnUntraced(function* (address: string) {
        const headers = { "cf-connecting-ip": address, "x-forwarded-for": String(Math.random()) };
        const { status, body } = yield* post(goal, "application/json", headers);
        if (status !== 201) return body.error;
        yield* watch(body.id, {});
        yield* Effect.sleep("200 millis");
        return status;
      });
      expect(yield* from("203.0.113.1")).toBe(201);
      expect(yield* from("203.0.113.1")).toContain("your runs for today");
      expect(yield* from("203.0.113.2")).toBe(201);
      expect(yield* from("203.0.113.3")).toContain("budget for today");
    }).pipe(
      Effect.provide(
        server(
          [
            {
              ...finish("not_possible", "No."),
              usage: { input_tokens: 0, output_tokens: 1_000_000 },
            },
          ],
          { runsPerDay: 1, dollarsPerDay: 1.9 },
        ),
      ),
    ),
  );

  it.live("answers only to its local name when it runs at home", () =>
    Effect.gen(function* () {
      const { address } = yield* HttpServer.HttpServer;
      const port = "port" in address ? address.port : 0;
      const status = (host: string) =>
        Effect.callback<number | undefined>((resume) => {
          const headers = { host, "content-type": "application/json" };
          request(
            { host: "127.0.0.1", port, method: "POST", path: "/api/runs", headers },
            (response) => {
              response.resume();
              resume(Effect.succeed(response.statusCode));
            },
          ).end("{}");
        });
      expect(yield* status(`evil.example:${port}`)).toBe(403);
      expect(yield* status(`localhost:${port}`)).toBe(400);
    }).pipe(Effect.provide(server([waiting], {}, false))),
  );

  it.live("refuses bad requests and unknown runs, and is healthy", () =>
    Effect.gen(function* () {
      const goal = JSON.stringify({ goal: "What does it cost?" });
      expect((yield* post(goal, "text/plain")).status).toBe(415);
      const bad = ["", "{", "{}", '{"goal":"  a  "}', JSON.stringify({ goal: "a".repeat(501) })];
      for (const body of [...bad, JSON.stringify({ goal: "abc", more: "a".repeat(20_000) })]) {
        const { status, body: answer } = yield* post(body);
        expect({ status, answer }).toEqual({
          status: 400,
          answer: { error: "A goal has 3 to 500 characters." },
        });
      }
      expect((yield* HttpClient.get("/api/runs/unknown/events")).status).toBe(404);
      expect((yield* HttpClient.del("/api/runs/unknown")).status).toBe(404);
      expect((yield* HttpClient.get("/health")).status).toBe(200);
    }).pipe(Effect.provide(server([waiting]))),
  );
});
