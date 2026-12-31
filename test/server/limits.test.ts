import { expect, it } from "vitest";
import { Limits, visitorKey } from "../../src/server/limits.ts";

const NOON = Date.parse("2026-06-01T12:00:00Z");
const DAY = 24 * 3_600_000;

const enter = (limits: Limits, visitor: string, now = NOON) => {
  const entry = limits.enter(visitor, now);
  return typeof entry === "string" ? { settle: () => {}, refusal: entry } : entry;
};

it("allows a number of runs per visitor and day", () => {
  const limits = new Limits({ runsPerDay: 2, dollarsPerDay: 100, dollarsPerRun: 1 });
  enter(limits, "a");
  enter(limits, "a");
  expect(enter(limits, "a")).toMatchObject({ refusal: "visitor" });
  expect(enter(limits, "b")).not.toHaveProperty("refusal");
  expect(enter(limits, "a", NOON + DAY)).not.toHaveProperty("refusal");
});

it("refuses limits that would never allow a run", () => {
  const options = { runsPerDay: 1, dollarsPerDay: 0.5, dollarsPerRun: 1 };
  expect(() => new Limits(options)).toThrow("MAX_RUN_DOLLARS");
});

it("sets the money of a run aside and counts its real cost at the end", () => {
  const limits = new Limits({ runsPerDay: 100, dollarsPerDay: 0.3, dollarsPerRun: 0.1 });
  const runs = [1, 2, 3].map(() => enter(limits, "a"));
  expect(runs.at(-1)).not.toHaveProperty("refusal");
  expect(enter(limits, "a")).toMatchObject({ refusal: "budget" });
  runs[0]?.settle(0.01);
  expect(enter(limits, "a")).toMatchObject({ refusal: "budget" });
  runs[1]?.settle(0.01);
  expect(enter(limits, "a")).not.toHaveProperty("refusal");
});

it("starts every day with the full budget", () => {
  const limits = new Limits({ runsPerDay: 100, dollarsPerDay: 0.1, dollarsPerRun: 0.1 });
  const late = enter(limits, "a", Date.parse("2026-06-01T23:59:00Z"));
  const morning = Date.parse("2026-06-02T00:01:00Z");
  expect(enter(limits, "a", morning)).not.toHaveProperty("refusal");
  late.settle(0);
  expect(enter(limits, "a", morning)).toMatchObject({ refusal: "budget" });
});

it("sees all addresses of a home network as one visitor", () => {
  expect(visitorKey("2001:db8:0:1:aaaa::1")).toBe("2001:db8:0:1");
  expect(visitorKey("2001:db8:0:1:bbbb:1:2:3")).toBe("2001:db8:0:1");
  expect(visitorKey("2001:db8::1")).toBe("2001:db8:0:0");
  expect(visitorKey("203.0.113.1")).toBe("203.0.113.1");
  expect(visitorKey("::ffff:203.0.113.1")).toBe("::ffff:203.0.113.1");
});
