import { randomUUID } from "node:crypto";
import {
  Clock,
  Context,
  Data,
  Deferred,
  Duration,
  Effect,
  Layer,
  Option,
  Stream,
  SubscriptionRef,
} from "effect";
import type { RunEvent } from "../agent/events.ts";
import { Model } from "../agent/model.ts";
import { type RunOptions, runGoal } from "../agent/run.ts";
import { type LimitOptions, Limits, type Refusal } from "./limits.ts";

/** Why a run cannot start: another one is going on, or a limit is reached. */
export class Refused extends Data.TaggedError("Refused")<{
  readonly reason: "busy" | "watchers" | Refusal;
}> {}
export class NotFound extends Data.TaggedError("NotFound") {}

export interface NumberedEvent {
  readonly number: number;
  readonly event: RunEvent;
}

export interface RunsOptions
  extends Pick<RunOptions, "maxSteps" | "maxSeconds" | "maxDollars" | "proxy">,
    Omit<LimitOptions, "dollarsPerRun"> {
  /** A run that nobody watches for this long is stopped. */
  readonly leaveAfter: Duration.Input;
}

interface Run {
  /** Older screenshots leave a gap, so that a long run does not fill the memory. */
  readonly events: SubscriptionRef.SubscriptionRef<ReadonlyArray<RunEvent | undefined>>;
  readonly cancel: Deferred.Deferred<void>;
  watchers: number;
  lastWatched: number;
}

/** Finished runs stay for visitors who reconnect. */
const KEPT_RUNS = 5;
/** Each watcher holds a connection and gets every screenshot. */
const MAX_WATCHERS = 5;

const hasEnded = (events: ReadonlyArray<RunEvent | undefined>) => events.at(-1)?.type === "ended";

const append = (events: ReadonlyArray<RunEvent | undefined>, event: RunEvent) => [
  ...(event.type === "screen"
    ? events.map((old) => (old?.type === "screen" ? undefined : old))
    : events),
  event,
];

/** Starts runs, one at a time, and lets visitors watch and stop them. */
export class Runs extends Context.Service<
  Runs,
  {
    readonly start: (goal: string, visitor: string) => Effect.Effect<string, Refused>;
    /**
     * All events with a higher number than `after`, first the past ones and then live. There is no
     * stream when the run has ended and the visitor has seen it all.
     */
    readonly watch: (
      id: string,
      after?: number,
    ) => Effect.Effect<Option.Option<Stream.Stream<NumberedEvent>>, NotFound | Refused>;
    readonly cancel: (id: string) => Effect.Effect<void, NotFound>;
  }
>()("browser-agent/server/Runs") {
  static readonly layer = ({ leaveAfter, runsPerDay, dollarsPerDay, ...options }: RunsOptions) =>
    Layer.effect(
      Runs,
      Effect.gen(function* () {
        const model = yield* Model;
        const scope = yield* Effect.scope;
        const runs = new Map<string, Run>();
        const patience = Duration.toMillis(leaveAfter);
        const limits = new Limits({
          runsPerDay,
          dollarsPerDay,
          dollarsPerRun: options.maxDollars,
        });
        let busy = false;

        const find = (id: string) =>
          Effect.suspend(() => {
            const run = runs.get(id);
            return run ? Effect.succeed(run) : Effect.fail(new NotFound());
          });

        const untilAbandoned = (run: Run) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            if (run.watchers > 0) run.lastWatched = now;
            return now - run.lastWatched >= patience;
          }).pipe(
            Effect.delay(Math.min(1000, patience)),
            Effect.repeat({ until: (abandoned) => abandoned }),
          );

        const start = Effect.fn("Runs.start")(function* (goal: string, visitor: string) {
          const now = yield* Clock.currentTimeMillis;
          if (busy) return yield* new Refused({ reason: "busy" });
          const entry = limits.enter(visitor, now);
          if (typeof entry === "string") return yield* new Refused({ reason: entry });
          busy = true;
          const id = randomUUID();
          const run: Run = {
            events: yield* SubscriptionRef.make<ReadonlyArray<RunEvent | undefined>>([]),
            cancel: yield* Deferred.make<void>(),
            watchers: 0,
            lastWatched: now,
          };
          runs.set(id, run);
          for (const old of [...runs.keys()].slice(0, -KEPT_RUNS)) runs.delete(old);
          yield* runGoal({
            ...options,
            goal,
            emit: (event) => SubscriptionRef.update(run.events, (events) => append(events, event)),
            cancelled: Effect.raceFirst(Deferred.await(run.cancel), untilAbandoned(run)),
          }).pipe(
            Effect.provideService(Model, model),
            Effect.tap(({ dollars }) => Effect.sync(() => entry.settle(dollars))),
            Effect.ensuring(
              Effect.sync(() => {
                busy = false;
              }),
            ),
            Effect.forkIn(scope),
          );
          return id;
        }, Effect.uninterruptible);

        const watch = Effect.fn("Runs.watch")(function* (id: string, after = -1) {
          const run = yield* find(id);
          const past = SubscriptionRef.getUnsafe(run.events);
          if (hasEnded(past) && after >= past.length - 1) return Option.none();
          if (run.watchers >= MAX_WATCHERS) return yield* new Refused({ reason: "watchers" });
          const enter = Effect.sync(() => {
            run.watchers += 1;
          });
          const leave = Effect.gen(function* () {
            run.watchers -= 1;
            run.lastWatched = yield* Clock.currentTimeMillis;
          });
          const events = Stream.fromEffect(enter).pipe(
            Stream.flatMap(() => SubscriptionRef.changes(run.events)),
            Stream.takeUntil(hasEnded),
            Stream.mapAccum(
              () => after + 1,
              (next, events) => [
                Math.max(next, events.length),
                events
                  .slice(next)
                  .flatMap((event, index) => (event ? [{ number: next + index, event }] : [])),
              ],
            ),
            Stream.ensuring(leave),
          );
          return Option.some(events);
        });

        const cancel = Effect.fn("Runs.cancel")(function* (id: string) {
          const run = yield* find(id);
          yield* Deferred.succeed(run.cancel, undefined);
        });

        return Runs.of({ start, watch, cancel });
      }),
    );
}
