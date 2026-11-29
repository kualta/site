// What the owner asks of the offload from the composer's Footage tab: Start, Pause and Stop now for each of its switches,
// which shoot days it keeps on this Mac, and when it clears the card. The site keeps the owner's last ask of each with
// when it was asked (`footage/lanes.json` for the switches, `footage/offload.json` for the rest); this Mac hears them in
// the answers it already gets (the pause check's, every 30 seconds, and its reports'), and does each once: a Start turns
// the switch on, a Pause stops it once what's in flight is done, a Stop now cuts that; a change of the kept days goes
// into keep.json as `/api/offload/keep` would put it. What it has done is kept in a file of its own (`asked.json`), so a
// restart doesn't do any again, and one asked while the app wasn't running is done when it is. The report says which
// it has taken, and why one couldn't be done, so the tab can tell an ask still on its way.
//
// The last ask wins, from wherever: the offload's HTTP API works as before, and the tab's next ask overrides what it did.

const WANTS = ["start", "pause", "stop"];
const list = (value) => (value === undefined ? [] : value);

/** Each kind of ask: where the site's answer has it, and what it is as the site says it, or null if it isn't one. */
const KINDS = {
  copy: ["lanes", laneAsk],
  send: ["lanes", laneAsk],
  keep: ["offload", keepAsk],
  card: ["offload", cardAsk],
};
const ASKS = Object.keys(KINDS);

function laneAsk(value) {
  if (!WANTS.includes(value?.want) || !Number.isFinite(value?.at)) return null;
  return { want: value.want, at: value.at };
}
/** The days to keep and to let go, and the clips to let go. What's in the lists is checked as it's done (keep.mjs). */
function keepAsk(value) {
  if (!Number.isFinite(value?.at)) return null;
  const [keep, release, letGo] = [value.keep, value.release, value.letGo].map(list);
  if (![keep, release, letGo].every(Array.isArray)) return null;
  return { keep, release, letGo, at: value.at };
}
function cardAsk(value) {
  if (!["copied", "sent"].includes(value?.after) || !Number.isFinite(value?.at)) return null;
  return { after: value.after, at: value.at };
}

/**
 * The tab's asks. `store` keeps what's been done (`read()`, `write(done)`): by kind, `{ at, error }`. `apply(kind, ask)`
 * does an ask (a switch's `{ want }`, the kept days' `{ keep, release, letGo }`, the card's `{ after }`), saying false
 * when it can't be done yet (asked again at the next answer), and throwing when it can't be done at all. `changed()`
 * hears each one taken. Nothing is done until `start()`, so the app is up first.
 */
export function footageAsks({
  store,
  apply,
  changed = () => {},
  log = (line) => console.error(`grade: asks: ${line}`),
}) {
  /** What's been done of each kind of ask. */
  let done = {};
  /** The asks as last heard. */
  let latest = {};
  let started = false;
  let working = false;
  let again = false;

  async function work() {
    if (working) {
      again = true;
      return;
    }
    working = true;
    try {
      do {
        again = false;
        for (const kind of ASKS) {
          const ask = latest[kind];
          if (!ask || ask.at <= (done[kind]?.at ?? 0)) continue;
          let error = null;
          try {
            if (!(await apply(kind, ask))) continue;
          } catch (failed) {
            error = failed.message;
            log(`couldn't ${ask.want ?? "change"} ${kind}: ${error}`);
          }
          done = { ...done, [kind]: { at: ask.at, error } };
          await store.write(done).catch((failed) => log(`couldn't keep what's been asked: ${failed.message}`));
          changed();
        }
      } while (again);
    } finally {
      working = false;
    }
  }

  return {
    /**
     * Takes the asks from an answer of the site's (its `lanes`, and its `offload`); an answer without one of those, as
     * from a site from before it said it, leaves what it would have said as it was.
     */
    learn(answer) {
      if (!answer || typeof answer !== "object") return;
      const next = { ...latest };
      for (const [kind, [from, read]] of Object.entries(KINDS)) {
        const asks = answer[from];
        if (asks && typeof asks === "object") next[kind] = read(asks[kind]);
      }
      latest = next;
      if (started) void work();
    },
    /** What's been done of each kind of ask, for the report. */
    heard: () => done,
    async start() {
      done = (await store.read().catch(() => null)) ?? {};
      started = true;
      await work();
    },
  };
}
