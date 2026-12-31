import { NodeHttpServer } from "@effect/platform-node";
import { Layer } from "effect";
import { HttpRouter } from "effect/http";
import { demoPage } from "../../src/server/page.ts";
import { BehindCloudflare, routes } from "../../src/server/routes.ts";
import { Runs, type RunsOptions } from "../../src/server/runs.ts";
import { scripted } from "./model.ts";

/** The whole server with a script in place of Claude. */
export const server = (
  script: Parameters<typeof scripted>,
  options: Partial<RunsOptions> = {},
  behindCloudflare = true,
) =>
  HttpRouter.serve(Layer.mergeAll(routes, demoPage), {
    disableLogger: true,
    disableListenLog: true,
  }).pipe(
    Layer.provide(
      Runs.layer({
        maxSteps: 5,
        maxSeconds: 25,
        maxDollars: 1,
        leaveAfter: "20 seconds",
        runsPerDay: 10,
        dollarsPerDay: 10,
        ...options,
      }),
    ),
    Layer.provide(scripted(...script).layer),
    Layer.provide(Layer.succeed(BehindCloudflare, behindCloudflare)),
    Layer.provideMerge(NodeHttpServer.layerTest),
  );
