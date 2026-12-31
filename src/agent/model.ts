import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaMessage,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages";
import { Context, Data, Effect, Layer, Redacted } from "effect";

/** The message is safe to show to a visitor. The cause goes to the log only. */
export class ModelError extends Data.TaggedError("ModelError")<{
  readonly message: string;
  /** The API refused the request, so it cost nothing. */
  readonly free?: boolean;
  readonly cause?: unknown;
}> {}

export type ModelRequest = Omit<MessageCreateParamsNonStreaming, "model" | "stream">;

const explain = (error: unknown) => {
  if (error instanceof Anthropic.AuthenticationError) return "Claude refused the API key.";
  if (error instanceof Anthropic.RateLimitError) return "Claude is busy. Try again in a minute.";
  if (error instanceof Anthropic.APIConnectionError) return "Claude could not be reached.";
  return "Claude could not answer.";
};

/** A visitor should not wait longer than this for one answer to begin. */
const MAX_WAIT_SECONDS = 60;

/** The API is overloaded or has a problem that may be over soon. */
const isBusy = ({ cause }: ModelError) =>
  cause instanceof Anthropic.APIError && (cause.status === 429 || cause.status >= 500);

/** The seconds that the API asks us to wait, or 0. */
const askedToWait = ({ cause }: ModelError) => {
  const seconds = cause instanceof Anthropic.APIError && Number(cause.headers?.get("retry-after"));
  return seconds || 0;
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
      // The client's own retries would hide a request that broke off, but may still cost money.
      const client = new Anthropic({
        apiKey: Redacted.value(options.apiKey),
        timeout: 90_000,
        maxRetries: 0,
      });
      return Model.of({
        name: options.model,
        reply: (request) => {
          const once = Effect.tryPromise({
            try: (signal) =>
              client.beta.messages.create({ ...request, model: options.model }, { signal }),
            catch: (cause) =>
              new ModelError({
                message: explain(cause),
                free: cause instanceof Anthropic.APIError && cause.status !== undefined,
                cause,
              }),
          });
          const attempt = (
            retries: number,
            seconds: number,
          ): Effect.Effect<BetaMessage, ModelError> =>
            Effect.catchTag(once, "ModelError", (error) =>
              retries > 0 && isBusy(error) && askedToWait(error) <= MAX_WAIT_SECONDS
                ? Effect.andThen(
                    Effect.sleep(`${askedToWait(error) || seconds} seconds`),
                    attempt(retries - 1, seconds * 2),
                  )
                : Effect.fail(error),
            );
          return attempt(2, 1).pipe(
            Effect.tapError(({ cause }) => Effect.logError("Claude's API failed", cause)),
          );
        },
      });
    });
}
