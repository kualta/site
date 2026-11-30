import { expect, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { Ledger, LedgerClip } from "@/lib/publisher/ledger";
import { type DayKeeping, dayKept, type KeepAsk, keepState, type MacDay } from "@/lib/publisher/mac";
import PublisherLedger from "./PublisherLedger";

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
const brought = "DJI_20261121100000_0005_D.MP4";
/** The Mac's days: the 22nd going to the cloud, the 21st with a clip kept by name, the 20th kept, and kept clips of no known day. */
const days: MacDay[] = [
  day(),
  day({ day: "2026-11-21", clips: 2, bytes: 1.8e9, keptClips: [brought] }),
  day({ day: "2026-11-20", clips: 1, bytes: 0.6e9, kept: true }),
  day({ day: "", clips: 0, bytes: 0, keptClips: ["IMG_4857.MOV"] }),
];
const keeping = (change: Partial<DayKeeping> = {}): DayKeeping => ({
  days,
  ask: undefined,
  heard: null,
  busy: false,
  trouble: null,
  onKeep: () => {},
  ...change,
});

const clip = (name: string, recorded: string, change: Partial<LedgerClip> = {}): LedgerClip => ({
  name,
  recorded,
  profile: "dlog2",
  duration: 30,
  size: 1e9,
  original: { camera: false, mac: true, cloudflare: false },
  graded: null,
  gradePending: false,
  thumb: true,
  ...change,
});
const ledger: Ledger = {
  updatedAt: "2026-11-29T10:00:00Z",
  camera: { name: "Pocket 4P", mounted: false, seenAt: null },
  archiveAt: null,
  clips: {
    DJI_20261122100000_0001_D: clip("DJI_20261122100000_0001_D.MP4", "2026-11-22T10:00:00"),
    DJI_20261121100000_0005_D: clip(brought, "2026-11-21T10:00:00"),
    DJI_20261120100000_0002_D: clip("DJI_20261120100000_0002_D.MP4", "2026-11-20T10:00:00"),
    // In the cloud alone, and with no copy left anywhere.
    DJI_20261108100000_0003_D: clip("DJI_20261108100000_0003_D.MP4", "2026-11-08T10:00:00", {
      original: { camera: false, mac: false, cloudflare: true },
    }),
    DJI_20261101100000_0004_D: clip("DJI_20261101100000_0004_D.MP4", "2026-11-01T10:00:00", {
      original: { camera: false, mac: false, cloudflare: false },
    }),
  },
  projects: { "014-walk": { clips: ["DJI_20261122100000_0001_D"], local: true, archived: false } },
};
const render = (with_: DayKeeping | null) =>
  renderToString(
    <PublisherLedger
      request={async () => ({})}
      ledger={ledger}
      error={null}
      keeping={with_}
      uploading={null}
      onGrade={() => {}}
      statsHref={() => ""}
      search=""
      onNavigate={() => {}}
    />,
  );
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
/** Each day's heading in the table, as text a part a slot: its date and clips, how it's kept, and its button. */
function headings(html: string) {
  const table = html.slice(html.indexOf('class="publisher-ledger-scroll"'));
  return [...table.matchAll(/<tr class="day">([\s\S]*?)<\/tr>/g)].map((row) =>
    [
      ...row[1].matchAll(
        /<(span|button)\b[^>]*class="publisher-ledger-(?:day|kept)"[^>]*>([^<]*)|<button\b[^>]*>([^<]*)/g,
      ),
    ]
      .map((part) => text(part[2] ?? part[3]))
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
  // Offloaded with its clips kept by name, they go with it; offloaded as a day only, they stay.
  expect(dayKept(some, ask({ release: ["2026-11-22"], letGo: [brought] }))).toEqual({ now: "some", asked: "none" });
  expect(dayKept(day({ kept: true, keptClips: [brought] }), ask({ release: ["2026-11-22"] }))).toEqual({
    now: "kept",
    asked: "some",
  });
  // Another day's change doesn't touch it.
  expect(dayKept(day(), ask({ keep: ["2026-11-21"] }))).toEqual({ now: "none", asked: "none" });
});

test("a day's heading says how the Mac keeps it, and its button asks the other way", () => {
  const now = keeping();
  expect(keepState("2026-11-22", now)).toEqual({ text: "Goes to the cloud", keep: true });
  expect(keepState("2026-11-21", now)).toEqual({ text: "1 clip kept", tone: "kept", title: brought, keep: false });
  expect(keepState("2026-11-20", now)).toEqual({ text: "Kept on this Mac", tone: "kept", keep: false });
  // A day the Mac doesn't list has nothing here to keep or offload.
  expect(keepState("2026-11-08", now)).toEqual({ text: "Not on this Mac", keep: null });
  // Without a date, its clips kept by name can be offloaded, but it can't be kept whole.
  expect(keepState("", now).keep).toBe(false);
  expect(keepState("", keeping({ days: [day({ day: "" })] })).keep).toBeNull();
});

test("a change on its way says so on its day until the Mac takes it, and can be taken back from there", () => {
  const asked = ask({ keep: ["2026-11-22"], release: ["2026-11-20"], at: 9 });
  const waiting = keeping({ ask: asked, heard: { at: 5, error: null } });
  expect(keepState("2026-11-22", waiting)).toEqual({ text: "Keeping…", tone: "moving", keep: false });
  expect(keepState("2026-11-20", waiting)).toEqual({ text: "Offloading…", tone: "moving", keep: true });
  expect(keepState("2026-11-21", waiting).text).toBe("1 clip kept");
  // Taken, it's as the Mac says.
  const taken = keeping({ ask: asked, heard: { at: 9, error: null }, days: [day({ kept: true }), ...days.slice(1)] });
  expect(keepState("2026-11-22", taken)).toEqual({ text: "Kept on this Mac", tone: "kept", keep: false });
});

test("a change the Mac couldn't make says why on the days it named, and one that couldn't be sent on its own", () => {
  const asked = ask({ keep: ["2026-11-22"], letGo: [brought], at: 9 });
  const refused = keeping({ ask: asked, heard: { at: 9, error: "The list of kept clips can't be read" } });
  expect(keepState("2026-11-22", refused)).toEqual({
    text: "Couldn't keep: The list of kept clips can't be read",
    tone: "bad",
    title: "Couldn't keep: The list of kept clips can't be read",
    keep: true,
  });
  expect(keepState("2026-11-21", refused).text).toBe("Couldn't offload: The list of kept clips can't be read");
  expect(keepState("2026-11-20", refused).text).toBe("Kept on this Mac");
  const unsent = keeping({ trouble: { days: ["2026-11-20"], error: "Couldn't ask: 503" } });
  expect(keepState("2026-11-20", unsent)).toMatchObject({ text: "Couldn't ask: 503", tone: "bad", keep: false });
  expect(keepState("2026-11-22", unsent).text).toBe("Goes to the cloud");
});

test("each day's heading in the table holds how it's kept and its Keep or Offload, named for its day", () => {
  const html = render(keeping());
  expect(headings(html)).toEqual([
    ["Sun 22 Nov · 1 clip", "Goes to the cloud", "Keep"],
    ["Sat 21 Nov · 1 clip", "1 clip kept", "Offload"],
    ["Fri 20 Nov · 1 clip", "Kept on this Mac", "Offload"],
    ["Sun 8 Nov · 1 clip", "Not on this Mac"],
    ["Sun 1 Nov · 1 clip", "Not on this Mac"],
  ]);
  expect(html).toContain('aria-label="Keep Sun 22 Nov on this Mac"');
  expect(html).toContain('aria-label="Offload Fri 20 Nov to the cloud"');
  // Offloading says what leaves this Mac.
  expect(html).toContain("each leaves this Mac once it&#x27;s safe there (0.6 GB here)");
  // On its way, the day says so; while an ask is on its way to the site, the buttons wait.
  const moving = render(keeping({ ask: ask({ keep: ["2026-11-22"] }), heard: null }));
  expect(headings(moving)[0]).toEqual(["Sun 22 Nov · 1 clip", "Keeping…", "Offload"]);
  const busy = render(keeping({ busy: true }));
  expect(busy.match(/<button type="button" disabled=""[^>]*aria-label="(Keep|Offload)/g)).toHaveLength(3);
});

test("before the Mac has said its days, the headings say only the day and its clips", () => {
  expect(headings(render(null))).toEqual([
    ["Sun 22 Nov · 1 clip"],
    ["Sat 21 Nov · 1 clip"],
    ["Fri 20 Nov · 1 clip"],
    ["Sun 8 Nov · 1 clip"],
    ["Sun 1 Nov · 1 clip"],
  ]);
});

test("a clip's picture plays it; the rest of its row is no click target", () => {
  const html = render(keeping());
  const body = html.slice(html.indexOf('class="publisher-ledger-scroll"'));
  // A clip with an original anywhere, on the Mac or in the cloud alone, plays from its picture; one with no copy left
  // has a picture that's only a picture.
  for (const number of ["0001", "0005", "0002", "0003"])
    expect(body).toMatch(
      new RegExp(`<button type="button" class="publisher-ledger-thumb" aria-label="Play clip ${number}"`),
    );
  expect(body).not.toContain('aria-label="Play clip 0004"');
  expect(body).toMatch(/<span class="publisher-ledger-thumb">/);
  // Rows are plain rows: no pointer, no focus, no role of their own.
  const rows = [...body.matchAll(/<tr\b[^>]*>/g)].map((row) => row[0]);
  expect(rows.length).toBe(1 + 5 + 5);
  for (const row of rows) expect(row).toMatch(/^<tr(?: class="day"| data-risk="(?:risk|lost)")?>$/);
  expect(body).not.toContain("data-plays");
});
