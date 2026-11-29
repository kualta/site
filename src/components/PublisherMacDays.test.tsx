import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { Ledger, LedgerClip } from "@/lib/publisher/ledger";
import { dayKept, type KeepAsk, type MacDay } from "@/lib/publisher/mac";
import { filmsByDay, keptText, MacDays } from "./PublisherMacDays";

const day = (change: Partial<MacDay> = {}): MacDay => ({
  day: "2026-11-22",
  clips: 76,
  bytes: 36.2e9,
  camera: { clips: 0, bytes: 0 },
  kept: false,
  keptClips: [],
  ...change,
});
const ask = (change: Partial<KeepAsk> = {}): KeepAsk => ({ keep: [], release: [], letGo: [], at: 9, ...change });
const brought = "DJI_20261101090000_0001_D.MP4";
const list: MacDay[] = [
  day({ camera: { clips: 12, bytes: 5.1e9 } }),
  day({ day: "2026-11-21", clips: 4, bytes: 1.8e9, kept: true }),
  day({ day: "2026-11-01", clips: 2, bytes: 0.6e9, keptClips: [brought] }),
  day({ day: "", clips: 0, bytes: 0, keptClips: ["IMG_4857.MOV"] }),
];
const clip = (name: string, recorded: string): LedgerClip => ({
  name,
  recorded,
  profile: "dlog2",
  duration: 30,
  size: 1e9,
  original: { camera: false, mac: true, cloudflare: false },
  graded: null,
  gradePending: false,
});
const ledger: Ledger = {
  updatedAt: "2026-11-29T10:00:00Z",
  camera: { name: "Pocket 4P", mounted: false, seenAt: null },
  archiveAt: null,
  clips: {
    DJI_20261122100000_0001_D: clip("DJI_20261122100000_0001_D.MP4", "2026-11-22T10:00:00"),
    DJI_20261122110000_0002_D: clip("DJI_20261122110000_0002_D.MP4", "2026-11-22T11:00:00"),
    DJI_20261121100000_0001_D: clip("DJI_20261121100000_0001_D.MP4", "2026-11-21T10:00:00"),
  },
  projects: {
    "014-walk": { clips: ["DJI_20261122100000_0001_D", "DJI_20261121100000_0001_D"], local: true, archived: false },
    "015-noon": { clips: ["DJI_20261122110000_0002_D"], local: true, archived: false },
  },
};
/** The list's rows as text, a cell a slot: each day's name, what's here and on the card, its films, how it's kept. */
function rows(html: string) {
  return [...html.matchAll(/<li class="publisher-mac-days-row"(?![^>]*data-head)[^>]*>([\s\S]*?)<\/li>/g)].map((row) =>
    [...row[1].matchAll(/<(?:span|button)\b[^>]*>([^<]*)/g)]
      .map((cell) => cell[1].replace(/&#x27;/g, "'"))
      .filter(Boolean),
  );
}

test("a day is kept whole, kept in part (clips brought back), or goes to the cloud; a change on its way shows as asked", () => {
  expect(dayKept(day(), undefined)).toEqual({ now: "none", asked: "none" });
  expect(dayKept(day({ kept: true }), undefined)).toEqual({ now: "kept", asked: "kept" });
  const some = day({ keptClips: [brought] });
  expect(dayKept(some, undefined)).toEqual({ now: "some", asked: "some" });
  expect(dayKept(day(), ask({ keep: ["2026-11-22"] }))).toEqual({ now: "none", asked: "kept" });
  expect(dayKept(day({ kept: true }), ask({ release: ["2026-11-22"] }))).toEqual({ now: "kept", asked: "none" });
  // Let go whole, its clips kept by name go with it; let go as a day only, they stay.
  expect(dayKept(some, ask({ release: ["2026-11-22"], letGo: [brought] }))).toEqual({ now: "some", asked: "none" });
  expect(dayKept(day({ kept: true, keptClips: [brought] }), ask({ release: ["2026-11-22"] }))).toEqual({
    now: "kept",
    asked: "some",
  });
  // Another day's change doesn't touch it.
  expect(dayKept(day(), ask({ keep: ["2026-11-21"] }))).toEqual({ now: "none", asked: "none" });
  expect(keptText(day(), { now: "none", asked: "none" })).toBe("Goes to the cloud");
  expect(keptText(day(), { now: "kept", asked: "kept" })).toBe("Kept on this Mac");
  expect(keptText(some, { now: "some", asked: "some" })).toBe("1 clip kept");
  expect(keptText(day(), { now: "none", asked: "kept" })).toBe("Keeping…");
  expect(keptText(day(), { now: "kept", asked: "none" })).toBe("Letting go…");
});

test("each day's films come from the ledger's, by the day its clips were recorded", () => {
  const films = filmsByDay(ledger);
  expect([...(films.get("2026-11-22") ?? [])].sort()).toEqual(["014-walk", "015-noon"]);
  expect([...(films.get("2026-11-21") ?? [])]).toEqual(["014-walk"]);
  expect(films.get("2026-11-01")).toBeUndefined();
  expect(filmsByDay(null).size).toBe(0);
});

test("the days say what's on the Mac and the card, the films using them, and how each is kept, with its own button", () => {
  const html = renderToString(<MacDays list={list} ask={undefined} heard={null} ledger={ledger} />);
  expect(rows(html)).toEqual([
    ["Sun 22 Nov", "76 clips · 36.2 GB", "12 clips · 5.1 GB", " on the card", "014, 015", "Goes to the cloud", "Keep"],
    ["Sat 21 Nov", "4 clips · 1.8 GB", "—", " on the card", "014 · walk", "Kept on this Mac", "Let go"],
    ["Sun 1 Nov", "2 clips · 0.6 GB", "—", " on the card", "—", "1 clip kept", "Let go"],
    ["Date unknown", "—", "—", " on the card", "—", "1 clip kept", "Let go"],
  ]);
  // Several films are named in full in a tooltip; each button says which day it's for.
  expect(html).toContain('title="014 · walk\n015 · noon"');
  expect(html).toContain('aria-label="Keep Sun 22 Nov on this Mac"');
  expect(html).toContain('aria-label="Let go of Sat 21 Nov"');
  // That a day not kept goes to the cloud is said whatever's ticked; with nothing ticked, the buttons above wait.
  expect(html).toContain("A day not kept goes to the cloud while Mac → Cloud is on");
  expect(html.match(/<button type="button" disabled="">(Keep on this Mac|Let go to the cloud)/g)).toHaveLength(2);
});

test("a change on its way says so on its days and above them, and one the Mac refused says why", () => {
  const asked = ask({ keep: ["2026-11-22"], release: ["2026-11-01"], letGo: [brought] });
  const html = renderToString(<MacDays list={list} ask={asked} heard={{ at: 5, error: null }} ledger={null} />);
  const [first, , third] = rows(html);
  expect(first).toContain("Keeping…");
  expect(third).toContain("Letting go…");
  // As asked, the next click on either goes the other way.
  expect(first.at(-1)).toBe("Let go");
  expect(third.at(-1)).toBe("Keep");
  expect(html).toContain("2 days on the way to the Mac");
  // Taken, it's as the Mac says; refused, it says why while it's the last change asked.
  const taken = renderToString(<MacDays list={list} ask={asked} heard={{ at: 9, error: null }} ledger={null} />);
  expect(taken).not.toContain("on the way to the Mac");
  const refused = renderToString(
    <MacDays list={list} ask={asked} heard={{ at: 9, error: "The list of kept clips can't be read" }} ledger={null} />,
  );
  expect(refused).toContain("Couldn&#x27;t change what&#x27;s kept: The list of kept clips can&#x27;t be read");
  expect(
    renderToString(<MacDays list={list} ask={asked} heard={null} ledger={null} trouble="Couldn't ask: 503" />),
  ).toContain("Couldn&#x27;t ask: 503");
});

test("with no days, or no word from the Mac yet, the list says so in a line of the same size", () => {
  expect(renderToString(<MacDays list={[]} ask={undefined} heard={null} ledger={null} />)).toContain(
    "No shoot days on this Mac or the card",
  );
  const none = renderToString(<MacDays list={null} ask={undefined} heard={null} ledger={null} />);
  expect(none).not.toContain("No shoot days");
  expect(none.match(/disabled=""/g)).toHaveLength(3);
});
