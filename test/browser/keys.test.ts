import { expect, it } from "vitest";
import { parseKey, parseModifiers } from "../../src/browser/keys.ts";

it.each([
  ["Return", "Enter"],
  ["BackSpace", "Backspace"],
  ["ctrl+a", "Control+a"],
  ["cmd+shift+p", "ControlOrMeta+Shift+p"],
  ["ctrl++", "Control++"],
  ["+", "+"],
  ["f5", "F5"],
  ["alt", "Alt"],
  ["nonsense", undefined],
  ["a+b", undefined],
  ["é", undefined],
  ["", undefined],
])("reads the key %s as %s", (name, key) => {
  expect(parseKey(name)).toBe(key);
});

it("reads modifiers only", () => {
  expect(parseModifiers("ctrl+Shift")).toEqual(["Control", "Shift"]);
  expect(parseModifiers("ctrl+a")).toBeUndefined();
});
