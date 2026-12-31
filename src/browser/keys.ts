/** Turns the key names Claude uses, such as "ctrl+a" or "Return", into Playwright's. */

const MODIFIERS: Record<string, "Control" | "Shift" | "Alt" | "ControlOrMeta"> = {
  ctrl: "Control",
  control: "Control",
  shift: "Shift",
  alt: "Alt",
  option: "Alt",
  cmd: "ControlOrMeta",
  command: "ControlOrMeta",
  meta: "ControlOrMeta",
  super: "ControlOrMeta",
  win: "ControlOrMeta",
};

const NAMED: Record<string, string> = {
  return: "Enter",
  enter: "Enter",
  tab: "Tab",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  insert: "Insert",
  escape: "Escape",
  esc: "Escape",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  page_up: "PageUp",
  pagedown: "PageDown",
  page_down: "PageDown",
  up: "ArrowUp",
  arrowup: "ArrowUp",
  down: "ArrowDown",
  arrowdown: "ArrowDown",
  left: "ArrowLeft",
  arrowleft: "ArrowLeft",
  right: "ArrowRight",
  arrowright: "ArrowRight",
};

export type Modifier = (typeof MODIFIERS)[string];

const modifier = (name: string) => MODIFIERS[name.toLowerCase()];

const plainKey = (name: string) =>
  NAMED[name.toLowerCase()] ??
  (/^f([1-9]|1[0-2])$/i.test(name) ? name.toUpperCase() : undefined) ??
  (/^[!-~]$/.test(name) ? name : undefined);

/** "ctrl+shift" as a list, or undefined when a name is not a modifier key. */
export const parseModifiers = (chord: string): Modifier[] | undefined => {
  const parts = chord.split("+").map((name) => modifier(name.trim()));
  return parts.every((part) => part !== undefined) ? parts : undefined;
};

/** One key with its modifiers, or undefined when a name is unknown. */
export const parseKey = (chord: string): string | undefined => {
  // The last "+" of "ctrl++" is the plus key itself.
  const parts = chord.split(/(?<=.)\+(?=.)/);
  const last = parts.pop() ?? "";
  const held = parts.map(modifier);
  const key = plainKey(last) ?? modifier(last);
  return key === undefined || held.includes(undefined) ? undefined : [...held, key].join("+");
};
