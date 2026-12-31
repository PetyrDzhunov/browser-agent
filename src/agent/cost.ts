import type { BetaUsage } from "@anthropic-ai/sdk/resources/beta";

interface Price {
  /** Dollars per million tokens. */
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
}

const DOLLARS_PER_SEARCH = 0.01;
/** From this prompt length on, Haiku costs five times as much. */
const HAIKU_LONG_PROMPT = 100_000;

/** From https://platform.claude.com/docs/en/about-claude/pricing, checked on 2026-12-31. */
const PRICES: Record<string, Price> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2 },
};

export const PRICED_MODELS = Object.keys(PRICES);

type Usage = Pick<BetaUsage, "input_tokens" | "output_tokens"> & Partial<BetaUsage>;

const tokenCost = (model: string, price: Price, usage: Usage): number => {
  const read = usage.cache_read_input_tokens ?? 0;
  const written = usage.cache_creation_input_tokens ?? 0;
  const prompt = usage.input_tokens + read + written;
  const factor = model === "claude-haiku-5-5" && prompt > HAIKU_LONG_PROMPT ? 5 : 1;
  const tokens =
    usage.input_tokens * price.input +
    written * price.input * 1.25 +
    read * price.cacheRead +
    usage.output_tokens * price.output;
  return (tokens * factor) / 1_000_000;
};

/** What one answer of the model cost, in dollars. */
export const costOf = (model: string, usage: Usage): number => {
  const price = PRICES[model];
  if (!price) throw new Error(`No price is known for the model ${model}.`);
  // With searches, one answer takes several prompts, and each has its own length.
  const prompts = usage.iterations?.filter((part) => part.type === "message") ?? [];
  const tokens = (prompts.length > 0 ? prompts : [usage]).map((part) =>
    tokenCost(model, price, part),
  );
  const searches = usage.server_tool_use?.web_search_requests ?? 0;
  return tokens.reduce((sum, cost) => sum + cost, 0) + searches * DOLLARS_PER_SEARCH;
};
