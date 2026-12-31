import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Redacted } from "effect";
import { settings } from "../src/settings.ts";

const load = (env: Record<string, string>) =>
  settings.pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env })),
  );

it.effect("uses the defaults when only the key is set", () =>
  Effect.gen(function* () {
    const loaded = yield* load({ ANTHROPIC_API_KEY: "test-key" });
    expect(loaded).toMatchObject({
      model: "claude-haiku-5-5",
      maxSteps: 20,
      maxRunSeconds: 180,
      maxRunDollars: 0.1,
      runsPerDay: 4,
      onRender: false,
      dollarsPerDay: 0.5,
      port: 3000,
    });
    expect(Redacted.value(loaded.apiKey)).toBe("test-key");
  }),
);

it.effect("never prints the key", () =>
  Effect.gen(function* () {
    const loaded = yield* load({ ANTHROPIC_API_KEY: "test-key" });
    expect(`${loaded.apiKey} ${JSON.stringify(loaded)}`).not.toContain("test-key");
  }),
);

it.effect("reads every setting from its variable", () =>
  Effect.gen(function* () {
    const loaded = yield* load({
      ANTHROPIC_API_KEY: "test-key",
      AGENT_MODEL: "claude-sonnet-5-6",
      MAX_STEPS: "1",
      MAX_RUN_SECONDS: "60",
      MAX_RUN_DOLLARS: "0.5",
      RUNS_PER_DAY: "2",
      DOLLARS_PER_DAY: "1.5",
      RENDER: "true",
      PORT: "8080",
    });
    expect(loaded).toMatchObject({
      model: "claude-sonnet-5-6",
      maxSteps: 1,
      maxRunSeconds: 60,
      maxRunDollars: 0.5,
      runsPerDay: 2,
      dollarsPerDay: 1.5,
      onRender: true,
      port: 8080,
    });
  }),
);

it.effect.each([{}, { ANTHROPIC_API_KEY: "" }])("fails without a key: %o", (env) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(load(env));
    expect(String(error)).toContain("ANTHROPIC_API_KEY");
  }),
);

const limits = ["MAX_STEPS", "MAX_RUN_SECONDS"].flatMap((name) =>
  ["0", "-1", "2.5", "many"].map((value) => [name, value] as const),
);

it.effect.each(limits)("refuses %s=%s", ([name, value]) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(load({ ANTHROPIC_API_KEY: "test-key", [name]: value }));
    expect(String(error)).toContain(name);
  }),
);

it.effect.each([
  { AGENT_MODEL: "claude-unknown" },
  { MAX_RUN_DOLLARS: "0" },
  { RUNS_PER_DAY: "0" },
  { RUNS_PER_DAY: "2.5" },
  { RUNS_PER_DAY: "many" },
  { DOLLARS_PER_DAY: "0" },
])("refuses a model without a price and useless limits: %o", (env) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(load({ ANTHROPIC_API_KEY: "test-key", ...env }));
    expect(String(error)).toContain(Object.keys(env)[0]);
  }),
);
