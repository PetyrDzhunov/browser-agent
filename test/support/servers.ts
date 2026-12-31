import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";

/** A web server on a free local port that counts how many connections reached it. */
export const testServer = (handler: RequestListener) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ port: number; connections: () => number; close: () => void }>((resolve) => {
          let connections = 0;
          const server = createServer(handler);
          server.on("connection", () => {
            connections += 1;
          });
          server.listen(0, "127.0.0.1", () =>
            resolve({
              port: (server.address() as AddressInfo).port,
              connections: () => connections,
              close: () => {
                server.close();
                server.closeAllConnections();
              },
            }),
          );
        }),
    ),
    ({ close }) => Effect.sync(close),
  );

export const html =
  (body: string): RequestListener =>
  (_request, response) => {
    response.setHeader("content-type", "text/html");
    response.end(body);
  };
