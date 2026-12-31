import { type LookupAddress, lookup as systemLookup } from "node:dns";
import {
  createServer,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  request,
  type ServerResponse,
} from "node:http";
import { type AddressInfo, connect, isIP, type LookupFunction, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { Data, Effect, type Scope } from "effect";
import { isPublicAddress } from "./address.ts";

export interface ProxyOptions {
  /** Decides on the exact address and port that will be connected to. */
  readonly allow?: (address: string, port: number) => boolean;
  /** Name lookup, replaceable in tests. */
  readonly lookup?: (hostname: string) => Promise<ReadonlyArray<LookupAddress>>;
}

export class ProxyStartError extends Data.TaggedError("ProxyStartError")<{
  readonly cause: unknown;
}> {}

class Refused extends Error {}

const CONNECT_TIMEOUT_MS = 15_000;
const HOP_BY_HOP = [
  "proxy-connection",
  "proxy-authorization",
  "connection",
  "keep-alive",
  "trailer",
];

/** The default rule: ordinary web ports on the public internet. */
export const publicWebOnly = (address: string, port: number) =>
  (port === 80 || port === 443) && isPublicAddress(address);

const lookupAll = (hostname: string) =>
  new Promise<ReadonlyArray<LookupAddress>>((resolve, reject) =>
    systemLookup(hostname, { all: true }, (error, found) =>
      error ? reject(error) : resolve(found),
    ),
  );

/**
 * A forward proxy on 127.0.0.1 that all browser traffic goes through. It looks each name up once,
 * checks every address found and connects to one of those same addresses, so redirects, page
 * resources, WebSockets and names that change their address are all covered by one rule.
 */
export const startProxy = ({
  allow = publicWebOnly,
  lookup = lookupAll,
}: ProxyOptions = {}): Effect.Effect<{ readonly url: string }, ProxyStartError, Scope.Scope> => {
  const target = (hostname: string, port: number) => {
    const host = hostname.replace(/^\[(.*)\]$/, "$1");
    // Node skips the lookup for a plain IP address, so that one is checked here.
    if (isIP(host) && !allow(host, port)) throw new Refused();
    const checkedLookup: LookupFunction = (name, _options, done) => {
      lookup(name).then(
        (found) => {
          if (found.length === 0 || !found.every(({ address }) => allow(address, port))) {
            done(new Refused(), []);
          } else {
            done(null, [...found]);
          }
        },
        (error) => done(error, []),
      );
    };
    // autoSelectFamily makes Node ask for, and try, all the addresses.
    return { host, port, lookup: checkedLookup, autoSelectFamily: true };
  };

  const statusFor = (error: unknown) => (error instanceof Refused ? 403 : 502);

  const forward = (incoming: IncomingMessage, outgoing: ServerResponse) => {
    const fail = (error: unknown) => {
      if (outgoing.headersSent) outgoing.destroy();
      else outgoing.writeHead(statusFor(error)).end();
    };
    try {
      const url = new URL(incoming.url ?? "");
      if (url.protocol !== "http:") throw new Refused();
      const headers: OutgoingHttpHeaders = { ...incoming.headers, host: url.host };
      for (const name of HOP_BY_HOP) delete headers[name];
      const upstream = request({
        ...target(url.hostname, Number(url.port || 80)),
        method: incoming.method,
        path: url.pathname + url.search,
        headers,
        agent: false,
        timeout: CONNECT_TIMEOUT_MS,
      });
      upstream.on("timeout", () => upstream.destroy(new Error("timeout")));
      upstream.on("socket", (socket) => socket.once("connect", () => upstream.setTimeout(0)));
      upstream.on("error", fail);
      upstream.on("response", (response) => {
        response.on("error", fail);
        for (const name of HOP_BY_HOP) delete response.headers[name];
        // Node accepts odd replies that it refuses to send on, such as status 099.
        try {
          outgoing.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(outgoing);
        } catch (error) {
          upstream.destroy();
          fail(error);
        }
      });
      outgoing.on("close", () => upstream.destroy());
      incoming.pipe(upstream);
    } catch (error) {
      fail(error);
    }
  };

  const tunnel = (incoming: IncomingMessage, client: Duplex, head: Buffer) => {
    const fail = (error: unknown) => client.end(`HTTP/1.1 ${statusFor(error)} Refused\r\n\r\n`);
    client.on("error", () => client.destroy());
    try {
      const url = new URL(`http://${incoming.url}`);
      const port = Number(/:(\d+)$/.exec(incoming.url ?? "")?.[1]);
      const upstream = connect({ ...target(url.hostname, port), timeout: CONNECT_TIMEOUT_MS });
      let connected = false;
      upstream.on("timeout", () => upstream.destroy(new Error("timeout")));
      upstream.on("error", (error) => (connected ? client.destroy() : fail(error)));
      upstream.on("connect", () => {
        connected = true;
        upstream.setTimeout(0);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        upstream.write(head);
        upstream.pipe(client).pipe(upstream);
      });
      client.on("close", () => upstream.destroy());
    } catch (error) {
      fail(error);
    }
  };

  return Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        new Promise<{ url: string; close: () => Promise<void> }>((resolve, reject) => {
          const open = new Set<Socket>();
          const server = createServer(forward);
          server.on("connect", tunnel);
          server.on("connection", (socket) => {
            open.add(socket);
            socket.on("close", () => open.delete(socket));
          });
          server.on("error", reject);
          server.listen(0, "127.0.0.1", () => {
            const { port } = server.address() as AddressInfo;
            resolve({
              url: `http://127.0.0.1:${port}`,
              close: () =>
                new Promise((closed) => {
                  server.close(() => closed());
                  for (const socket of open) socket.destroy();
                }),
            });
          });
        }),
      catch: (cause) => new ProxyStartError({ cause }),
    }),
    ({ close }) => Effect.promise(close),
  );
};
