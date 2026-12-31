import { Config, Schema } from "effect";

const PositiveInt = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThan(0));

/** Everything the app reads from environment variables. The key stays redacted in logs. */
export const settings = Config.all({
  apiKey: Config.Redacted("ANTHROPIC_API_KEY"),
  model: Config.NonEmptyString("AGENT_MODEL").pipe(Config.withDefault("claude-haiku-5-5")),
  maxSteps: Config.schema(PositiveInt, "MAX_STEPS").pipe(Config.withDefault(20)),
  maxRunSeconds: Config.schema(PositiveInt, "MAX_RUN_SECONDS").pipe(Config.withDefault(180)),
  port: Config.Port("PORT").pipe(Config.withDefault(3000)),
});

export type Settings = Config.Success<typeof settings>;
