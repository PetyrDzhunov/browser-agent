import { request } from "node:http";
import { type AddressInfo, connect, createServer } from "node:net";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { type ProxyOptions, publicWebOnly, startProxy } from "../../src/safety/proxy.ts";
import { html, testServer } from "../support/servers.ts";

const get = (proxyUrl: string, url: string) =>
  Effect.promise(
    () =>
      new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
        const { hostname, port } = new URL(proxyUrl);
        request({ hostname, port, path: url, headers: { host: "ignored" } }, (response) => {
          let body = "";
          response.on("data", (chunk) => {
            body += chunk;
          });
          response.on("end", () => resolve({ status: response.statusCode, body }));
        })
          .on("error", reject)
          .end();
      }),
  );

const openTunnel = (proxyUrl: string, target: string) =>
  Effect.promise(
    () =>
      new Promise<string>((resolve, reject) => {
        const { hostname, port } = new URL(proxyUrl);
        const socket = connect(Number(port), hostname, () =>
          socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`),
        );
        socket.once("data", (data) => {
          socket.destroy();
          resolve(String(data).slice(0, 12));
        });
        socket.on("error", reject);
      }),
  );

const names: Record<string, string[]> = {
  "site.test": ["127.0.0.1"],
  "mixed.test": ["93.184.215.14", "127.0.0.1"],
};
const lookup: NonNullable<ProxyOptions["lookup"]> = async (name) =>
  (names[name] ?? []).map((address) => ({ address, family: 4 }));

it.effect("passes requests and tunnels to an allowed address", () =>
  Effect.gen(function* () {
    const site = yield* testServer(html("hello"));
    const proxy = yield* startProxy({ lookup, allow: (_, port) => port === site.port });
    expect(yield* get(proxy.url, `http://site.test:${site.port}/a?b=c`)).toEqual({
      status: 200,
      body: "hello",
    });
    expect(yield* openTunnel(proxy.url, `site.test:${site.port}`)).toBe("HTTP/1.1 200");
  }),
);

it.effect("by default never connects to this computer, by number or by name", () =>
  Effect.gen(function* () {
    const internal = yield* testServer(html("secret"));
    const proxy = yield* startProxy({ lookup });
    for (const host of [
      "127.0.0.1",
      "127.1",
      "2130706433",
      "[::1]",
      "[::ffff:7f00:1]",
      "site.test",
    ]) {
      const target = `${host}:${internal.port}`;
      expect((yield* get(proxy.url, `http://${target}/`)).status).toBe(403);
      expect(yield* openTunnel(proxy.url, target)).toBe("HTTP/1.1 403");
    }
    expect(internal.connections()).toBe(0);
  }),
);

it.effect("refuses a name when any of its addresses is refused", () =>
  Effect.gen(function* () {
    const proxy = yield* startProxy({ lookup });
    expect((yield* get(proxy.url, "http://mixed.test/")).status).toBe(403);
    expect(yield* openTunnel(proxy.url, "mixed.test:443")).toBe("HTTP/1.1 403");
  }),
);

it.effect("connects to the address it checked, not to a later answer", () =>
  Effect.gen(function* () {
    const site = yield* testServer(html("hello"));
    let lookups = 0;
    const checked: string[] = [];
    const proxy = yield* startProxy({
      lookup: async () => {
        lookups += 1;
        return [{ address: "127.0.0.1", family: 4 }];
      },
      allow: (address) => {
        checked.push(address);
        return true;
      },
    });
    yield* get(proxy.url, `http://changing.test:${site.port}/`);
    expect({ lookups, checked }).toEqual({ lookups: 1, checked: ["127.0.0.1"] });
  }),
);

it.effect("refuses unusual ports and answers 502 when a name does not exist", () =>
  Effect.gen(function* () {
    const proxy = yield* startProxy({
      lookup: () => Promise.reject(new Error("ENOTFOUND")),
    });
    expect(yield* openTunnel(proxy.url, "8.8.8.8:22")).toBe("HTTP/1.1 403");
    expect(yield* openTunnel(proxy.url, "8.8.8.8")).toBe("HTTP/1.1 403");
    expect((yield* get(proxy.url, "http://missing.test/")).status).toBe(502);
  }),
);

it("allows only web ports on public addresses by default", () => {
  expect([publicWebOnly("8.8.8.8", 80), publicWebOnly("8.8.8.8", 443)]).toEqual([true, true]);
  expect([publicWebOnly("8.8.8.8", 22), publicWebOnly("10.0.0.1", 443)]).toEqual([false, false]);
});

it.effect("refuses private addresses on web ports too", () =>
  Effect.gen(function* () {
    const proxy = yield* startProxy();
    for (const host of ["127.0.0.1", "2130706433", "[::1]", "169.254.169.254"]) {
      expect((yield* get(proxy.url, `http://${host}/`)).status, host).toBe(403);
      expect(yield* openTunnel(proxy.url, `${host}:443`), host).toBe("HTTP/1.1 403");
    }
  }),
);

/** Sends raw text to a port and returns everything that comes back. */
const raw = (port: number, first: string, then?: string) =>
  Effect.promise(
    () =>
      new Promise<string>((resolve) => {
        let received = "";
        const socket = connect(port, "127.0.0.1", () => socket.write(first));
        socket.on("data", (data) => {
          if (received === "" && then) socket.write(then);
          received += data;
        });
        socket.on("error", () => {});
        socket.on("close", () => resolve(received));
      }),
  );

it.effect("carries data through a tunnel, also when it arrives with the request", () =>
  Effect.gen(function* () {
    const site = yield* testServer(html("hello"));
    const proxy = yield* startProxy({ allow: () => true });
    const port = Number(new URL(proxy.url).port);
    const open = `CONNECT 127.0.0.1:${site.port} HTTP/1.1\r\nHost: x\r\n\r\n`;
    const ask = "GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n";
    expect(yield* raw(port, open, ask)).toContain("hello");
    expect(yield* raw(port, open + ask)).toContain("hello");
  }),
);

it.effect("sends the request on unchanged, apart from the proxy's own headers", () =>
  Effect.gen(function* () {
    const site = yield* testServer(async (request, response) => {
      const body = (await request.toArray()).join("");
      const { host, ...headers } = request.headers;
      const secret = headers["proxy-authorization"] ?? "none";
      response.end(JSON.stringify([request.method, request.url, host, secret, body]));
    });
    const proxy = yield* startProxy({ allow: () => true });
    const url = `http://127.0.0.1:${site.port}/a?b=c`;
    const reply = yield* raw(
      Number(new URL(proxy.url).port),
      `POST ${url} HTTP/1.1\r\nHost: ignored\r\nProxy-Authorization: x\r\nConnection: close\r\nContent-Length: 4\r\n\r\ndata`,
    );
    expect(reply).toContain(
      JSON.stringify(["POST", "/a?b=c", `127.0.0.1:${site.port}`, "none", "data"]),
    );
  }),
);

it.effect.each([
  ["an invalid status", "HTTP/1.1 099 x\r\nContent-Length: 0\r\n\r\n"],
  ["conflicting headers", "HTTP/1.1 200 OK\r\nTrailer: x\r\nContent-Length: 1\r\n\r\na"],
  ["half a reply", "HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nshort"],
])("survives a site that answers with %s", ([, answer = ""]) =>
  Effect.gen(function* () {
    const hostile = yield* Effect.acquireRelease(
      Effect.promise(
        () =>
          new Promise<ReturnType<typeof createServer>>((resolve) => {
            const server = createServer((socket) => {
              socket.on("error", () => {});
              socket.once("data", () => socket.end(answer));
            });
            server.listen(0, "127.0.0.1", () => resolve(server));
          }),
      ),
      (server) => Effect.sync(() => server.close()),
    );
    const site = yield* testServer(html("hello"));
    const proxy = yield* startProxy({ allow: () => true });
    const { port } = hostile.address() as AddressInfo;
    yield* raw(
      Number(new URL(proxy.url).port),
      `GET http://127.0.0.1:${port}/ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`,
    );
    expect((yield* get(proxy.url, `http://127.0.0.1:${site.port}/`)).status).toBe(200);
  }),
);
