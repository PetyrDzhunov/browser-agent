import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaMessage,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages";
import { Context, Data, Effect, Layer, Redacted } from "effect";

/** The message is safe to show to a visitor. The cause goes to the log only. */
export class ModelError extends Data.TaggedError("ModelError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export type ModelRequest = Omit<MessageCreateParamsNonStreaming, "model" | "stream">;

const explain = (error: unknown) => {
  if (error instanceof Anthropic.AuthenticationError) return "Claude refused the API key.";
  if (error instanceof Anthropic.RateLimitError) return "Claude is busy. Try again in a minute.";
  if (error instanceof Anthropic.APIConnectionError) return "Claude could not be reached.";
  return "Claude could not answer.";
};

/** Claude, or a scripted stand-in for it in tests. */
export class Model extends Context.Service<
  Model,
  {
    readonly name: string;
    readonly reply: (request: ModelRequest) => Effect.Effect<BetaMessage, ModelError>;
  }
>()("browser-agent/agent/Model") {
  static readonly layer = (options: {
    readonly apiKey: Redacted.Redacted;
    readonly model: string;
  }) =>
    Layer.sync(Model, () => {
      const client = new Anthropic({ apiKey: Redacted.value(options.apiKey), timeout: 90_000 });
      return Model.of({
        name: options.model,
        reply: (request) =>
          Effect.tryPromise({
            try: (signal) =>
              client.beta.messages.create({ ...request, model: options.model }, { signal }),
            catch: (cause) => new ModelError({ message: explain(cause), cause }),
          }).pipe(Effect.tapError(({ cause }) => Effect.logError("Claude's API failed", cause))),
      });
    });
}
