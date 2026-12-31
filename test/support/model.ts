import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta";
import { Effect, Layer } from "effect";
import { Model, type ModelError, type ModelRequest } from "../../src/agent/model.ts";

export type Reply = Partial<Omit<BetaMessage, "usage">> & { usage?: Partial<BetaMessage["usage"]> };
type Step = Reply | ((request: ModelRequest) => Reply) | Effect.Effect<never, ModelError>;

let calls = 0;

/** A call to the browser, or to one of our own tools. */
export const use = (name: string, input: unknown, toolset?: "browser") => {
  calls += 1;
  return {
    type: "tool_use",
    id: `toolu_${calls}`,
    name,
    input,
    ...(toolset ? { toolset_name: toolset } : {}),
  } as BetaMessage["content"][number];
};

export const browse = (name: string, input: unknown = {}) => use(name, input, "browser");

export const say = (text: string) =>
  ({ type: "text", text, citations: null }) as BetaMessage["content"][number];

export const tools = (...content: BetaMessage["content"]): Reply => ({
  content,
  stop_reason: "tool_use",
});

export const finish = (status: string, answer: string, ...sources: string[]) =>
  tools(use("finish", { status, answer, sources }));

/** The answer of the separate check. */
export const verdict = (confirmed: boolean, reason: string): Reply => ({
  content: [say(JSON.stringify({ reason, confirmed }))],
});

/** Plays a script instead of asking Claude. The last step repeats. Records every request. */
export const scripted = (...steps: Step[]) => {
  const requests: ModelRequest[] = [];
  const layer = Layer.succeed(Model, {
    name: "claude-haiku-5-5",
    reply: (request) =>
      Effect.suspend(() => {
        const step = steps[Math.min(requests.length, steps.length - 1)] ?? {};
        requests.push(request);
        if (Effect.isEffect(step)) return step;
        const reply = typeof step === "function" ? step(request) : step;
        return Effect.succeed({
          content: [],
          stop_reason: "end_turn",
          ...reply,
          usage: { input_tokens: 1000, output_tokens: 100, ...reply.usage },
        } as unknown as BetaMessage);
      }),
  });
  return { layer, requests };
};
