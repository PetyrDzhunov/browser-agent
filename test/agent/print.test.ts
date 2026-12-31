import { expect, it } from "vitest";
import { print } from "../../src/agent/print.ts";

it("keeps text from a web page from controlling the terminal", () => {
  const text = "\u001b]0;x\u0007ok\r\n\tb\u009b2J";
  expect(print({ type: "note", text })).toBe("  ]0;xok\n\tb2J");
});
