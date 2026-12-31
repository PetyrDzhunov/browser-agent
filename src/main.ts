import { createServer } from "node:http";
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { Model } from "./agent/model.ts";
import { demoPage } from "./server/page.ts";
import { BehindCloudflare, routes } from "./server/routes.ts";
import { Runs } from "./server/runs.ts";
import { settings } from "./settings.ts";

const server = Effect.map(settings, ({ port, apiKey, model, onRender, ...limits }) =>
  // No request log: the address of a run is the key to it.
  HttpRouter.serve(Layer.mergeAll(routes, demoPage), { disableLogger: true }).pipe(
    Layer.provide(
      Runs.layer({
        maxSteps: limits.maxSteps,
        maxSeconds: limits.maxRunSeconds,
        maxDollars: limits.maxRunDollars,
        runsPerDay: limits.runsPerDay,
        dollarsPerDay: limits.dollarsPerDay,
        leaveAfter: "30 seconds",
      }),
    ),
    Layer.provide(Model.layer({ apiKey, model })),
    Layer.provide(Layer.succeed(BehindCloudflare, onRender)),
    // At home, nobody else on the network can reach it.
    Layer.provide(
      NodeHttpServer.layer(createServer, { port, host: onRender ? "0.0.0.0" : "127.0.0.1" }),
    ),
  ),
);

NodeRuntime.runMain(Layer.launch(Layer.unwrap(server)));
