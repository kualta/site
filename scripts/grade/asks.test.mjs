import { expect, test } from "bun:test";
import { footageAsks } from "./asks.mjs";

/** The asks against an offload that only notes what it's told, and a store that keeps what's been done. */
function harness({ kept = {}, apply } = {}) {
  const store = { done: kept, writes: 0 };
  const did = [];
  const changed = [];
  const logged = [];
  const asks = footageAsks({
    store: {
      read: async () => store.done,
      write: async (done) => {
        store.writes++;
        store.done = done;
      },
    },
    apply:
      apply ??
      (async (kind, ask) => {
        did.push(ask.want ? `${ask.want} ${kind}` : `${kind} ${JSON.stringify({ ...ask, at: undefined })}`);
        return true;
      }),
    changed: () => changed.push(true),
    log: (line) => logged.push(line),
  });
  return { asks, store, did, changed, logged };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** An answer of the site's with the switches' asks. */
const lanes = (asked) => ({ lanes: asked });

test("does each ask once, by when it was asked, and keeps what it's done", async () => {
  const { asks, store, did, changed } = harness();
  // Heard before it starts, it waits for the app to be up.
  asks.learn(lanes({ copy: { want: "start", at: 10 } }));
  await settle();
  expect(did).toEqual([]);
  await asks.start();
  expect(did).toEqual(["start copy"]);
  expect(store.done).toEqual({ copy: { at: 10, error: null } });
  expect(changed).toHaveLength(1);
  // The same asks again, as every answer says them, do nothing more.
  asks.learn(lanes({ copy: { want: "start", at: 10 } }));
  await settle();
  expect(did).toEqual(["start copy"]);
  // A later one is done, each switch by itself; Stop now as well as Pause.
  asks.learn(lanes({ copy: { want: "pause", at: 20 }, send: { want: "start", at: 15 } }));
  await settle();
  asks.learn(lanes({ copy: { want: "stop", at: 21 }, send: { want: "start", at: 15 } }));
  await settle();
  expect(did).toEqual(["start copy", "pause copy", "start send", "stop copy"]);
  expect(asks.heard()).toEqual({ copy: { at: 21, error: null }, send: { at: 15, error: null } });
});

test("the kept days and the card's clearing are asked the same way, from the answer's offload", async () => {
  const { asks, store, did } = harness();
  await asks.start();
  const keep = { keep: ["2026-11-21"], release: ["2026-11-22"], letGo: ["DJI_1.MP4"], at: 30 };
  asks.learn({ lanes: {}, offload: { keep, card: { after: "sent", at: 31 } } });
  await settle();
  expect(did).toEqual([
    `keep ${JSON.stringify({ keep: ["2026-11-21"], release: ["2026-11-22"], letGo: ["DJI_1.MP4"] })}`,
    `card ${JSON.stringify({ after: "sent" })}`,
  ]);
  expect(store.done).toEqual({ keep: { at: 30, error: null }, card: { at: 31, error: null } });
  // An answer from a site that says no offload asks (or no switches') leaves those as they were heard.
  asks.learn(lanes({ send: { want: "start", at: 40 } }));
  asks.learn({ offload: { keep: { ...keep, at: 50 } } });
  await settle();
  expect(did.slice(2)).toEqual([
    "start send",
    `keep ${JSON.stringify({ keep: keep.keep, release: keep.release, letGo: keep.letGo })}`,
  ]);
  // A change with only some of its lists has none in the rest.
  asks.learn({ offload: { keep: { release: ["2026-11-21"], at: 60 } } });
  await settle();
  expect(did.at(-1)).toBe(`keep ${JSON.stringify({ keep: [], release: ["2026-11-21"], letGo: [] })}`);
});

test("after a restart nothing done is done again, and what was asked meanwhile is", async () => {
  const { asks, did } = harness({
    kept: { copy: { at: 20, error: null }, send: { at: 15, error: null }, keep: { at: 30, error: null } },
  });
  asks.learn({
    lanes: { copy: { want: "pause", at: 20 }, send: { want: "pause", at: 30 } },
    offload: { keep: { keep: ["2026-11-21"], at: 30 }, card: { after: "copied", at: 31 } },
  });
  await asks.start();
  expect(did).toEqual(["pause send", `card ${JSON.stringify({ after: "copied" })}`]);
});

test("one that can't be done yet is tried at the next answer; one that can't be done at all says why", async () => {
  const world = { ready: false };
  const tried = [];
  const { asks, store, logged } = harness({
    apply: async (kind, ask) => {
      tried.push(`${ask.want ?? "change"} ${kind}`);
      if (kind === "send") throw new Error("Pair the crossposter helper first");
      if (kind === "keep") throw new Error("days must be a list of dates like 2026-11-08");
      return world.ready;
    },
  });
  await asks.start();
  const answer = {
    lanes: { copy: { want: "start", at: 5 }, send: { want: "start", at: 6 } },
    offload: { keep: { keep: ["21 Nov"], at: 7 } },
  };
  asks.learn(answer);
  await settle();
  expect(store.done).toEqual({
    send: { at: 6, error: "Pair the crossposter helper first" },
    keep: { at: 7, error: "days must be a list of dates like 2026-11-08" },
  });
  expect(logged).toEqual([
    "couldn't start send: Pair the crossposter helper first",
    "couldn't change keep: days must be a list of dates like 2026-11-08",
  ]);
  world.ready = true;
  asks.learn(answer);
  await settle();
  expect(tried).toEqual(["start copy", "start send", "change keep", "start copy"]);
  expect(asks.heard().copy).toEqual({ at: 5, error: null });
});

test("what isn't an ask is passed over, and an answer without asks changes nothing", async () => {
  const { asks, did } = harness();
  await asks.start();
  asks.learn(undefined);
  asks.learn(null);
  asks.learn({
    lanes: { copy: { want: "cut", at: 5 }, send: { want: "start", at: "soon" }, exports: { want: "start", at: 5 } },
    offload: {
      keep: { keep: "2026-11-21", at: 5 },
      card: { after: "never", at: 5 },
      other: { at: 5 },
    },
  });
  asks.learn({ offload: { keep: { keep: ["2026-11-21"] }, card: { after: "sent" } } });
  await settle();
  expect(did).toEqual([]);
});

test("asks heard while one is being done are done after it, in turn", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const did = [];
  const { asks } = harness({
    apply: async (kind, ask) => {
      did.push(`${ask.want} ${kind}`);
      if (did.length === 1) await gate;
      return true;
    },
  });
  await asks.start();
  asks.learn(lanes({ send: { want: "start", at: 1 } }));
  asks.learn(lanes({ send: { want: "pause", at: 2 } }));
  await settle();
  expect(did).toEqual(["start send"]);
  release();
  await settle();
  await settle();
  expect(did).toEqual(["start send", "pause send"]);
});
