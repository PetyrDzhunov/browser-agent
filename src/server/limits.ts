export interface LimitOptions {
  /** Of one visitor. */
  readonly runsPerDay: number;
  readonly dollarsPerDay: number;
  /** What one run may cost. It is set aside before the run starts. */
  readonly dollarsPerRun: number;
}

export type Refusal = "visitor" | "budget";

/** Networks give a home a whole range of IPv6 addresses, so its first half stands for the visitor. */
export const visitorKey = (address: string): string => {
  if (!address.includes(":") || address.includes(".")) return address;
  const [start = "", end] = address.split("::");
  const head = start.split(":").filter(Boolean);
  const tail = end === undefined ? [] : end.split(":").filter(Boolean);
  const zeros = Array.from({ length: Math.max(0, 8 - head.length - tail.length) }, () => "0");
  const groups = end === undefined ? head : [...head, ...zeros, ...tail];
  return groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(":");
};

/**
 * Counts runs and money of a day (UTC) in memory. A restart forgets it all, so the spending limit in
 * the Claude Console stays the real guarantee.
 */
export class Limits {
  readonly #options: LimitOptions;
  readonly #runs = new Map<string, number>();
  #day = "";
  #dollars = 0;

  constructor(options: LimitOptions) {
    if (options.dollarsPerRun > options.dollarsPerDay) {
      throw new Error("MAX_RUN_DOLLARS must not be more than DOLLARS_PER_DAY.");
    }
    this.#options = options;
  }

  /** Allows a run and sets its money aside, or says which limit is reached. */
  enter(visitor: string, now: number): { settle: (dollars: number) => void } | Refusal {
    const { runsPerDay, dollarsPerDay, dollarsPerRun } = this.#options;
    const day = new Date(now).toISOString().slice(0, 10);
    if (day !== this.#day) {
      this.#day = day;
      this.#dollars = 0;
      this.#runs.clear();
    }
    const key = visitorKey(visitor);
    const runs = this.#runs.get(key) ?? 0;
    if (runs >= runsPerDay) return "visitor";
    // A tiny margin, because sums of cents are not exact.
    if (this.#dollars + dollarsPerRun > dollarsPerDay + 1e-9) return "budget";
    this.#runs.set(key, runs + 1);
    this.#dollars += dollarsPerRun;
    return {
      settle: (dollars) => {
        // The money of a run that went past midnight was set aside on the day before.
        if (day === this.#day) this.#dollars += dollars - dollarsPerRun;
      },
    };
  }
}
