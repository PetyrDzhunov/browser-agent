import type { RunEvent } from "./events.ts";

const line = (event: RunEvent): string | undefined => {
  switch (event.type) {
    case "note":
      return `  ${event.text}`;
    case "search":
      return `- Search for "${event.query}"`;
    case "action":
      return `- ${event.text}${event.ok ? "" : " (failed)"}`;
    case "check":
      return `- Check the answer: ${event.confirmed ? "confirmed" : "not confirmed"}. ${event.reason}`;
    case "screen":
      return undefined;
    case "ended": {
      const { status, answer, sources, steps, seconds, dollars } = event.outcome;
      const cost = `${steps} steps, ${seconds} s, $${dollars.toFixed(4)}`;
      return ["", `${status} (${cost})`, answer, ...sources].join("\n");
    }
  }
};

/** An event as plain text. Text from a web page must not be able to control the terminal. */
export const print = (event: RunEvent): string | undefined =>
  line(event)?.replace(/[^\P{Cc}\n\t]/gu, "");
