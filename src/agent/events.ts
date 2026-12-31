export type Status =
  "met" | "not_possible" | "not_confirmed" | "limit_reached" | "cancelled" | "error";

/** How a run ended. There is always exactly one. */
export interface Outcome {
  readonly status: Status;
  /** The answer when the goal is met, otherwise the reason it is not. */
  readonly answer: string;
  readonly sources: ReadonlyArray<string>;
  readonly steps: number;
  readonly seconds: number;
  readonly dollars: number;
}

/** What a visitor can watch while a run is going on. */
export type RunEvent =
  | { readonly type: "note"; readonly text: string }
  | { readonly type: "search"; readonly query: string }
  | { readonly type: "action"; readonly text: string; readonly ok: boolean }
  | { readonly type: "screen"; readonly url: string; readonly jpeg: string }
  | { readonly type: "check"; readonly confirmed: boolean; readonly reason: string }
  | { readonly type: "ended"; readonly outcome: Outcome };

const text = (value: unknown) => String(value ?? "").slice(0, 200);

/** One browser action in plain words. */
export const describe = (name: string, input: unknown): string => {
  const values = (input ?? {}) as Record<string, unknown>;
  switch (name) {
    case "navigate":
      return ["back", "forward", "reload"].includes(text(values.url))
        ? `Go ${text(values.url)}`
        : `Open ${text(values.url)}`;
    case "read_page":
    case "get_page_text":
      return "Read the page";
    case "find":
      return `Look for "${text(values.query)}"`;
    case "left_click":
      return "Click";
    case "type":
      return `Type "${text(values.text)}"`;
    case "form_input":
      return `Fill in "${text(values.value)}"`;
    case "key":
      return `Press ${text(values.text)}`;
    case "scroll":
      return `Scroll ${text(values.scroll_direction)}`;
    case "screenshot":
      return "Look at the page";
    case "wait":
      return "Wait";
    default:
      return name.replaceAll("_", " ");
  }
};
