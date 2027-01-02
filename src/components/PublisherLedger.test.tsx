import { afterAll, beforeAll, expect, setSystemTime, test } from "bun:test";
import { renderToString } from "react-dom/server";
import type { Ledger, LedgerClip } from "@/lib/publisher/ledger";
import { type DayKeeping, dayKept, type KeepAsk, keepState, type MacDay } from "@/lib/publisher/mac";
import PublisherLedger from "./PublisherLedger";

// the headings leave the year out only while it is this one
beforeAll(() => void setSystemTime(new Date("2026-11-23T12:00:00Z")));
afterAll(() => void setSystemTime());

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
    // Graded, and up on YouTube.
    DJI_20261120100000_0002_D: clip("DJI_20261120100000_0002_D.MP4", "2026-11-20T10:00:00", {
      graded: {
        look: "Umbra",
        at: "2026-11-20T12:00:00Z",
        size: 5e8,
        mac: true,
        cloudflare: false,
        youtube: { video: "abcDEF12345", at: "2026-11-20T13:00:00Z", current: true },
      },
    }),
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
const render = (
  with_: DayKeeping | null,
  { search = "", uploading = null }: { search?: string; uploading?: { name: string; share: number } | null } = {},
) =>
  renderToString(
    <PublisherLedger
      request={async () => ({})}
      ledger={ledger}
      error={null}
      keeping={with_}
      uploading={uploading}
      onGrade={() => {}}
      statsHref={() => ""}
      search={search}
      onNavigate={() => {}}
    />,
  );
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
/** Each day's heading in the grid, as text a part a slot: its date and clips, how it's kept, and its button. */
function headings(html: string) {
  return [...html.matchAll(/<div class="publisher-ledger-dayhead">([\s\S]*?)<\/div>/g)].map((head) =>
    [...head[1].matchAll(/<(?:h3|span|button)\b[^>]*>([^<]*)/g)].map((part) => text(part[1])).filter(Boolean),
  );
}
/** A clip's card, by the ledger's key for it. */
function card(html: string, key: string) {
  const found = new RegExp(
    `<button type="button" class="publisher-raw publisher-ledger-card" data-clip="${key}"[\\s\\S]*?</button>`,
  ).exec(html);
  if (!found) throw new Error(`no card for ${key}`);
  return found[0];
}
/** The clip's player, open by its address: each of its facts as a label and what it says, in order. */
function facts(html: string) {
  const dialog = html.slice(html.indexOf("<dialog"));
  return [...dialog.matchAll(/<dt>([^<]*)<\/dt><dd[^>]*>([\s\S]*?)<\/dd>/g)].map((fact) => [fact[1], text(fact[2])]);
}
/** A button in the player, by what it says or its label: whether it's disabled, and its tooltip. */
function button(html: string, name: string) {
  const dialog = html.slice(html.indexOf("<dialog"));
  const found = [...dialog.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].find(
    (one) => text(one[2]) === name || one[1].includes(`aria-label="${name}"`),
  );
  if (!found) throw new Error(`no button ${name}`);
  const title = /title="([^"]*)"/.exec(found[1])?.[1];
  return { disabled: found[1].includes('disabled=""'), title: title === undefined ? null : text(title) };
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

test("each day's heading in the grid holds how it's kept and its Keep or Offload, named for its day", () => {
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
  expect(busy.match(/<button(?=[^>]* disabled="")[^>]*aria-label="(Keep|Offload)/g)).toHaveLength(3);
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

test("every clip is a card, a button: its picture, length, number and time, and where it is", () => {
  const html = render(keeping());
  expect(html).not.toContain("<table");
  // Under each day's heading, its cards, each a button of its own; nothing else on them is a control.
  const groups = [...html.matchAll(/<section class="publisher-ledger-group" data-day="([^"]*)"/g)].map((day) => day[1]);
  expect(groups).toEqual(["2026-11-22", "2026-11-21", "2026-11-20", "2026-11-08", "2026-11-01"]);
  expect(html.match(/<li><button type="button" class="publisher-raw publisher-ledger-card"/g)).toHaveLength(5);
  const first = card(html, "DJI_20261122100000_0001_D");
  expect(first).toContain('aria-label="Play clip 0001"');
  expect(first.match(/<(?:button|a)\b/g)).toHaveLength(1);
  // The picture loads as it comes into view, into a box already its size; its length over it, its number and the time
  // it was shot under it.
  expect(first).toMatch(
    /<img src="\/api\/publisher\/footage\/thumbs\/DJI_20261122100000_0001_D\.jpg" alt="" loading="lazy"/,
  );
  expect(text(first)).toBe("0:30000110:00");
  // Where it is, each place in its own slot: the Mac alone, here; in the cloud and on YouTube, for others.
  const places = (key: string) =>
    [...card(html, key).matchAll(/data-place="(\w+)"( data-has="true")?/g)].filter((p) => p[2]).map((p) => p[1]);
  expect(places("DJI_20261122100000_0001_D")).toEqual(["Mac"]);
  expect(places("DJI_20261120100000_0002_D")).toEqual(["Mac", "YouTube"]);
  expect(places("DJI_20261108100000_0003_D")).toEqual(["Cloud"]);
  // One with no copy left says so, faded, and opens to what's known of it without a play mark.
  const gone = card(html, "DJI_20261101100000_0004_D");
  expect(gone).toContain('data-lost="true"');
  expect(gone).toContain('aria-label="Clip 0004: no copy left"');
  expect(gone).toContain("No copy left");
  expect(gone).not.toContain('class="play"');
  expect(places("DJI_20261101100000_0004_D")).toEqual([]);
  // The clip going up to YouTube says how far.
  const up = render(keeping(), { uploading: { name: "DJI_20261121100000_0005_D.MP4", share: 40 } });
  expect(card(up, "DJI_20261121100000_0005_D")).toContain('data-tone="busy">Uploading 40%</span>');
  // The cards' size is the grid's, as chosen.
  expect(html).toContain('<div class="publisher-ledger-days" data-size="small">');
});

test("a clip's player holds all that's known of it, with Grade and Finder as its card's row had them", () => {
  // On the Mac: opens in Grade and shows in Finder; the first in the grid, so the next is the only way to step.
  const mac = render(keeping(), { search: "?clip=DJI_20261122100000_0001_D" });
  expect(facts(mac)).toEqual([
    ["File", "DJI_20261122100000_0001_D.MP4"],
    ["Size", "1.00 GB"],
    ["Length", "0:30"],
    ["Profile", "D-Log2"],
    ["Grade", "Not graded"],
    ["Films", "014 · walk"],
    ["Camera", "No"],
    ["Mac", "Yes"],
    ["Cloud", "No"],
    ["YouTube", "No"],
  ]);
  expect(mac).toMatch(
    /<h2 id="publisher-archive-player-title">Clip <!-- -->0001<small>Sun 22 Nov<!-- -->, 10:00:00<\/small>/,
  );
  expect(mac).toContain('<a href="?project=014-walk">014 · walk</a>');
  expect(button(mac, "Open in Grade")).toEqual({ disabled: false, title: null });
  expect(button(mac, "Open in Finder")).toEqual({ disabled: false, title: null });
  expect(button(mac, "Previous clip").disabled).toBe(true);
  expect(button(mac, "Next clip").disabled).toBe(false);

  // Graded and up on YouTube, and going up again: how far, until it's up; then its video.
  const graded = render(keeping(), {
    search: "?clip=DJI_20261120100000_0002_D",
    uploading: { name: "DJI_20261120100000_0002_D.MP4", share: 40 },
  });
  expect(Object.fromEntries(facts(graded))).toMatchObject({ Grade: "Umbra", YouTube: "Uploading 40%" });
  const up = render(keeping(), { search: "?clip=DJI_20261120100000_0002_D" });
  expect(Object.fromEntries(facts(up))).toMatchObject({ YouTube: "Watch" });
  expect(up).toContain('href="https://youtu.be/abcDEF12345" target="_blank" rel="noreferrer"');

  // In the cloud alone: brought to the Mac, and nothing there to show in Finder, which says why.
  const cloud = render(keeping(), { search: "?clip=DJI_20261108100000_0003_D" });
  expect(Object.fromEntries(facts(cloud))).toMatchObject({ Films: "None", Mac: "No", Cloud: "Yes" });
  expect(button(cloud, "Bring to Mac")).toEqual({ disabled: false, title: null });
  const away = { disabled: true, title: "Its original isn't on the camera or the Mac" };
  expect(button(cloud, "Open in Finder")).toEqual(away);
  // No copy left: neither, and both say why; it steps back, and no further on.
  const gone = render(keeping(), { search: "?clip=DJI_20261101100000_0004_D" });
  expect(button(gone, "Open in Grade")).toEqual(away);
  expect(button(gone, "Open in Finder")).toEqual(away);
  expect(button(gone, "Previous clip").disabled).toBe(false);
  expect(button(gone, "Next clip").disabled).toBe(true);
});
