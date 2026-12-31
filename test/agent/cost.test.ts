import { expect, it } from "vitest";
import { costOf } from "../../src/agent/cost.ts";

const million = 1_000_000;

it("prices every kind of token, and each search", () => {
  expect(costOf("claude-sonnet-5-6", { input_tokens: million, output_tokens: million })).toBe(12);
  const cached = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 50_000,
    cache_creation_input_tokens: 40_000,
    server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 },
  };
  expect(costOf("claude-haiku-5-5", cached)).toBeCloseTo(0.0005 + 0.005 + 0.02, 6);
});

it("uses Haiku's higher price for long prompts, counting cached tokens", () => {
  const usage = { input_tokens: 1, output_tokens: 1000, cache_read_input_tokens: 100_000 };
  expect(costOf("claude-haiku-5-5", usage)).toBeCloseTo(5 * (0.001 + 0.0005), 5);
  const written = { output_tokens: 0, cache_creation_input_tokens: 100_000 };
  expect(costOf("claude-haiku-5-5", { ...written, input_tokens: 1 })).toBeCloseTo(0.0625, 5);
  expect(costOf("claude-haiku-5-5", { ...written, input_tokens: 0 })).toBeCloseTo(0.0125, 5);
});

it("prices each prompt of an answer with searches on its own", () => {
  const part = { type: "message", input_tokens: 60_000, output_tokens: 0 };
  const usage = { input_tokens: 120_000, output_tokens: 0, iterations: [part, part] as never };
  expect(costOf("claude-haiku-5-5", usage)).toBeCloseTo(0.012, 6);
});

it("refuses a model without a known price", () => {
  expect(() => costOf("claude-unknown", { input_tokens: 1, output_tokens: 1 })).toThrow("No price");
});
