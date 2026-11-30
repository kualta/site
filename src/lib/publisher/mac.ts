/*
 * What the grade app on the Mac says of its offload (scripts/grade/report.mjs), for the Footage tab's This Mac: each
 * switch's state, speed and time left; what's left for each, and the space on the card and the Mac; the clips passed
 * over, the transcripts and what's kept; each shoot day on the Mac or the card, and whether it's kept; when the card is
 * cleared; and which of the tab's asks it has taken. It's one small object in the media bucket, checked here field by
 * field and stored as checked, so the tab reads only these fields.
 */
import { momentLabel } from "./dates";

/** The switches the tab shows: Camera → Mac and Mac → Cloud. */
export const MAC_LANES = ["copy", "send"] as const;
export type MacLaneName = (typeof MAC_LANES)[number];
export const LANE_NAMES: Record<MacLaneName, string> = { copy: "Camera → Mac", send: "Mac → Cloud" };
const STATES = ["idle", "running", "paused", "waiting", "stopping", "done", "stopped", "failed"] as const;
export type MacLaneState = (typeof STATES)[number];

export interface MacLane {
  state: MacLaneState;
  /** Bytes a second, and seconds left at that; null while it isn't moving or hasn't been measured. */
  speed: number | null;
  left: number | null;
  /** What it waits for (`camera`, `network`, `room`, `cloudflare`, `page`, `owner`, or what went wrong), and why. */
  waiting: { for: string; why: string; until: string | null } | null;
  error: string | null;
  /**
   * The clips in flight, each with the bytes gone of its size: the card's one, or the uploads going together. Missing
   * from a report kept from before the Mac said it.
   */
  current?: InFlight[];
}
export interface InFlight {
  name: string;
  sent: number;
  size: number;
}
/** A volume's bytes in use, and its size. */
export interface Space {
  used: number;
  total: number;
}
/**
 * The tab's last ask of a kind (a switch's, the kept days', the card's) that the Mac has taken, by when it was asked, and
 * why it couldn't be done.
 */
export interface Heard {
  at: number;
  error: string | null;
}
export interface MacReport {
  version: 1;
  /** When the Mac made it. */
  at: string;
  /**
   * The longest the Mac lets go by before it says how things stand again, even unchanged, in ms: null from a Mac from
   * before it said so.
   */
  every: number | null;
  running: boolean;
  lanes: Record<MacLaneName, MacLane>;
  /** The card: plugged in or not, its clips to copy, and its space while it's plugged in. */
  camera: { mounted: boolean; clips: number; bytes: number; space: Space | null };
  /** Movies/Original's clips to send, and the space on the volume that holds it. */
  mac: { clips: number; bytes: number; space: Space | null };
  skipped: { lane: MacLaneName; name: string; why: string }[];
  /** Clips waiting for a transcript, those that failed (and the last one's why), and those made but not yet sent. */
  transcripts: { waiting: number; failed: number; toSend: number; error: string | null };
  /** Shoot days kept on this Mac (never sent), and how many clips here are kept. */
  kept: { days: string[]; clips: number };
  /** Each shoot day with clips on the Mac or the card, or kept, newest first: none from a Mac from before it said so. */
  days: MacDay[];
  /** When the card's clips are deleted from it: once on this Mac, or once in the cloud; null from an older Mac. */
  clearCardAfter: CardAfter | null;
  heard: Record<AskKind, Heard | null>;
}
/**
 * A shoot day as the Mac says it: its clips in Movies/Original and their bytes, those on the card it doesn't have yet,
 * whether the whole day is kept on the Mac, and the clips of it kept by name (those brought back). `day` is "" for kept
 * clips of no known day.
 */
export interface MacDay {
  day: string;
  clips: number;
  bytes: number;
  camera: { clips: number; bytes: number };
  kept: boolean;
  keptClips: string[];
}
export type CardAfter = "copied" | "sent";
/** What the tab asks of the offload: each switch, the kept days, and when the card is cleared. */
export const ASK_KINDS = ["copy", "send", "keep", "card"] as const;
export type AskKind = (typeof ASK_KINDS)[number];

/** Far more than a report with every list at its longest. */
export const MAX_MAC_REPORT = 64 * 1024;
const MOST_SKIPPED = 100;
const MOST_DAYS = 400;
/** The clips kept by name a day names, at most. */
const MOST_NAMED = 200;
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
/** A clip's file name as keep.json holds it. */
const isClip = (value: string) => /^[^/\\]{1,255}$/.test(value);

class Invalid extends Error {}
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Invalid();
  return value as Record<string, unknown>;
};
/** A whole, or any, number from 0 up to `most`. */
function amount(value: unknown, most = 1e15, whole = false): number {
  const fine = typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= most;
  if (!fine || (whole && !Number.isInteger(value))) throw new Invalid();
  return value;
}
const count = (value: unknown) => amount(value, 1e7, true);
const maybe = <T>(value: unknown, read: (value: unknown) => T): T | null => (value === null ? null : read(value));
/** What a report from before the field was added leaves out, as none. */
const optional = <T>(value: unknown, read: (value: unknown) => T): T | null =>
  value === undefined ? null : maybe(value, read);
function flag(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Invalid();
  return value;
}
function text(value: unknown, most = 600): string {
  if (typeof value !== "string" || value.length > most) throw new Invalid();
  return value;
}
function time(value: unknown): string {
  if (typeof value !== "string" || value.length > 40 || !Number.isFinite(Date.parse(value))) throw new Invalid();
  return value;
}
function oneOf<T extends string>(value: unknown, among: readonly T[]): T {
  if (!among.includes(value as T)) throw new Invalid();
  return value as T;
}
function list<T>(value: unknown, most: number, read: (value: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > most) throw new Invalid();
  return value.map(read);
}

function lane(value: unknown): MacLane {
  const l = object(value);
  const waiting = maybe(l.waiting, (value) => {
    const w = object(value);
    return { for: text(w.for, 40), why: text(w.why), until: maybe(w.until, time) };
  });
  return {
    state: oneOf(l.state, STATES),
    speed: maybe(l.speed, (value) => amount(value, 1e12)),
    left: maybe(l.left, (value) => amount(value, 1e9)),
    waiting,
    error: maybe(l.error, text),
    // A report from before the Mac said what's in flight has none.
    current: l.current === undefined ? [] : list(l.current, 8, inFlight),
  };
}
function inFlight(value: unknown): InFlight {
  const f = object(value);
  const size = amount(f.size);
  return { name: text(f.name, 200), sent: Math.min(amount(f.sent), size), size };
}
function space(value: unknown): Space {
  const s = object(value);
  const [used, total] = [amount(s.used), amount(s.total)];
  if (used > total) throw new Invalid();
  return { used, total };
}
function heard(value: unknown): Heard {
  const h = object(value);
  return { at: amount(h.at), error: maybe(h.error, text) };
}
function macDay(value: unknown): MacDay {
  const d = object(value);
  const day = text(d.day, 10);
  if (day && !isDay(day)) throw new Invalid();
  const camera = object(d.camera);
  return {
    day,
    clips: count(d.clips),
    bytes: amount(d.bytes),
    camera: { clips: count(camera.clips), bytes: amount(camera.bytes) },
    kept: flag(d.kept),
    keptClips: list(d.keptClips, MOST_NAMED, (name) => {
      if (!isClip(text(name, 255))) throw new Invalid();
      return name as string;
    }),
  };
}

/** The report as the grade app sent it, with only the fields the tab reads; null if anything in it is amiss. */
export function readMacReport(value: unknown): MacReport | null {
  try {
    const r = object(value);
    if (r.version !== 1) return null;
    const lanes = object(r.lanes);
    const camera = object(r.camera);
    const mac = object(r.mac);
    const transcripts = object(r.transcripts);
    const kept = object(r.kept);
    const asked = r.heard === undefined ? {} : object(r.heard);
    return {
      version: 1,
      at: time(r.at),
      every: optional(r.every, (value) => amount(value, 86_400_000, true)),
      running: flag(r.running),
      lanes: { copy: lane(lanes.copy), send: lane(lanes.send) },
      camera: {
        mounted: flag(camera.mounted),
        clips: count(camera.clips),
        bytes: amount(camera.bytes),
        space: optional(camera.space, space),
      },
      mac: { clips: count(mac.clips), bytes: amount(mac.bytes), space: optional(mac.space, space) },
      skipped: list(r.skipped, MOST_SKIPPED, (value) => {
        const s = object(value);
        return { lane: oneOf(s.lane, MAC_LANES), name: text(s.name, 200), why: text(s.why) };
      }),
      transcripts: {
        waiting: count(transcripts.waiting),
        failed: count(transcripts.failed),
        toSend: count(transcripts.toSend),
        error: maybe(transcripts.error, text),
      },
      kept: { days: list(kept.days, MOST_DAYS, (value) => text(value, 20)), clips: count(kept.clips) },
      days: r.days === undefined ? [] : list(r.days, MOST_DAYS, macDay),
      clearCardAfter: optional(r.clearCardAfter, (value) => oneOf(value, ["copied", "sent"] as const)),
      heard: {
        copy: optional(asked.copy, heard),
        send: optional(asked.send, heard),
        keep: optional(asked.keep, heard),
        card: optional(asked.card, heard),
      },
    };
  } catch (error) {
    if (error instanceof Invalid) return null;
    throw error;
  }
}

/**
 * What the owner last asked of a switch from the tab, and when (the site's clock): kept until the next. Pause sees what's
 * in flight through; Stop now cuts it.
 */
export const LANE_WANTS = ["start", "pause", "stop"] as const;
export type LaneWant = (typeof LANE_WANTS)[number];
export interface LaneAsk {
  want: LaneWant;
  at: number;
}
export type LaneAsks = Partial<Record<MacLaneName, LaneAsk>>;
/** The asks as stored, with any that's amiss left out. */
export function readLaneAsks(value: unknown): LaneAsks {
  const asks: LaneAsks = {};
  if (!value || typeof value !== "object") return asks;
  for (const name of MAC_LANES) {
    const ask = (value as Record<string, Partial<LaneAsk> | undefined>)[name];
    if (LANE_WANTS.includes(ask?.want as LaneWant) && Number.isFinite(ask?.at))
      asks[name] = { want: ask?.want as LaneWant, at: Number(ask?.at) };
  }
  return asks;
}

/**
 * The owner's change to the days kept on the Mac, as the tab asked it and when: days to keep, days to offload
 * (`release`), and the clips kept by name (on any day) to let go with them. The rest stays as it is on the Mac. Asks made before the Mac takes
 * one are folded into it, so the last ask of each day wins.
 */
export interface KeepAsk {
  keep: string[];
  release: string[];
  letGo: string[];
  at: number;
}
/** When the card's clips are deleted from it, as the owner last asked. */
export interface CardAsk {
  after: CardAfter;
  at: number;
}
/** The owner's asks of the offload besides each switch's, as the site keeps them. */
export interface OffloadAsks {
  keep?: KeepAsk;
  card?: CardAsk;
}
/** The most days or clips one change names. */
export const MOST_ASKED = 400;
const strings = (value: unknown, fits: (value: string) => boolean) =>
  Array.isArray(value) && value.length <= MOST_ASKED && value.every((one) => typeof one === "string" && fits(one));
/** The asks as stored, with any that's amiss left out. */
export function readOffloadAsks(value: unknown): OffloadAsks {
  const asks: OffloadAsks = {};
  if (!value || typeof value !== "object") return asks;
  const { keep, card } = value as Record<string, Partial<KeepAsk & CardAsk> | undefined>;
  if (
    Number.isFinite(keep?.at) &&
    strings(keep?.keep, isDay) &&
    strings(keep?.release, isDay) &&
    strings(keep?.letGo, isClip)
  )
    asks.keep = {
      keep: keep?.keep as string[],
      release: keep?.release as string[],
      letGo: keep?.letGo as string[],
      at: Number(keep?.at),
    };
  if ((card?.after === "copied" || card?.after === "sent") && Number.isFinite(card.at))
    asks.card = { after: card.after, at: Number(card.at) };
  return asks;
}
/** An ask the Mac hasn't taken yet, by its last report; one it has, or none, is undefined. */
export function pending<T extends { at: number }>(ask: T | undefined, taken: Heard | null | undefined) {
  return ask && ask.at > (taken?.at ?? 0) ? ask : undefined;
}

/**
 * The days `days` kept (`keep`) or offloaded, folded into the change still on its way to the Mac, if there is one; or a
 * new change. Offloading a day lets go of the clips of it the Mac says are kept by name too. Says the change to keep, asked
 * at `now`, or null when there's nothing to change.
 */
export function keepChange(
  days: string[],
  keep: boolean,
  report: Pick<MacReport, "days" | "heard">,
  stored: KeepAsk | undefined,
  now: number,
): KeepAsk | null {
  const was = pending(stored, report.heard.keep);
  const asked = new Set(days);
  const dated = days.filter(isDay);
  const without = (from: string[] = []) => from.filter((day) => !asked.has(day));
  // Its clips kept by name go with a day let go, and stay with a day kept again.
  const letGo = new Set(was?.letGo);
  for (const day of report.days.filter((one) => asked.has(one.day)))
    for (const clip of day.keptClips) {
      if (keep) letGo.delete(clip);
      else letGo.add(clip);
    }
  const change = {
    keep: [...new Set([...without(was?.keep), ...(keep ? dated : [])])].sort(),
    release: [...new Set([...without(was?.release), ...(keep ? [] : dated)])].sort(),
    letGo: [...letGo].sort(),
  };
  if (!change.keep.length && !change.release.length && !change.letGo.length) return null;
  return { ...change, at: Math.max(now, (stored?.at ?? 0) + 1) };
}

/** How a day stands, as the Mac last said: all of it kept, some of its clips, or none (it goes to the cloud). */
export type DayKept = "kept" | "some" | "none";
const keptOf = (day: MacDay): DayKept => (day.kept ? "kept" : day.keptClips.length ? "some" : "none");
/**
 * How a day stands once the change on its way is taken (the same, unless it names it) and as the Mac says it now: the
 * tab shows the one, and that it's on its way while they differ.
 */
export function dayKept(day: MacDay, ask: KeepAsk | undefined): { now: DayKept; asked: DayKept } {
  let whole = day.kept;
  if (ask?.keep.includes(day.day)) whole = true;
  else if (ask?.release.includes(day.day)) whole = false;
  const named = day.keptClips.filter((clip) => !ask?.letGo.includes(clip));
  return { now: keptOf(day), asked: whole ? "kept" : named.length ? "some" : "none" };
}

/**
 * What the footage table's shoot days take from the Mac to show and change how each is kept: its days as it last said
 * them, the change on its way and what it has taken of it, whether an ask is on its way to the site, and why the tab's
 * last one couldn't be sent, with the days it was of.
 */
export interface DayKeeping {
  days: MacDay[];
  ask: KeepAsk | undefined;
  heard: Heard | null | undefined;
  busy: boolean;
  trouble: { days: string[]; error: string } | null;
  onKeep: (days: string[], keep: boolean) => void;
}
/**
 * What a shoot day's heading says of it on this Mac (`tone`: kept whole or in part, a change on its way, or one that
 * couldn't be made), and what its button asks: to keep it (true), to offload it (false), or nothing (null).
 */
export interface KeepState {
  text: string;
  tone?: "kept" | "moving" | "bad";
  title?: string;
  keep: boolean | null;
}
const clipCount = (count: number) => `${count} ${count === 1 ? "clip" : "clips"}`;
/** Whether a change names a day: keeps it, lets it go, or lets go of a clip of it kept by name. */
const names = (ask: KeepAsk, day: MacDay) =>
  ask.keep.includes(day.day) || ask.release.includes(day.day) || day.keptClips.some((clip) => ask.letGo.includes(clip));

/**
 * How a shoot day stands on this Mac, by its date ("" for clips of no known day): as the Mac last said, or as asked
 * while that's on its way, when the button asks the other way, so a change on its way can be taken back. A day the Mac
 * doesn't list has nothing here or on the card to keep. A change of it the Mac refused says why while it's the last one
 * asked, and one that couldn't be sent says why until the next.
 */
export function keepState(day: string, keeping: DayKeeping): KeepState {
  const mac = keeping.days.find((one) => one.day === day);
  if (!mac) return { text: "Not on this Mac", keep: null };
  const { ask, heard, trouble } = keeping;
  const { now, asked } = dayKept(mac, pending(ask, heard));
  let keep: boolean | null = asked === "none";
  // Without a date a day can't be kept whole: its clips kept by name can only be offloaded.
  if (keep && !day) keep = null;
  let state: KeepState = { text: "Goes to the cloud", keep };
  if (asked !== now) state = { text: asked === "kept" ? "Keeping…" : "Offloading…", tone: "moving", keep };
  else if (now === "kept") state = { text: "Kept on this Mac", tone: "kept", keep };
  else if (now === "some")
    state = { text: `${clipCount(mac.keptClips.length)} kept`, tone: "kept", title: mac.keptClips.join("\n"), keep };
  if (trouble?.days.includes(day)) return { ...state, text: trouble.error, tone: "bad", title: trouble.error };
  if (ask && heard?.error && ask.at === heard.at && names(ask, mac)) {
    const text = `Couldn't ${ask.keep.includes(day) ? "keep" : "offload"}: ${heard.error}`;
    return { ...state, text, tone: "bad", title: text };
  }
  return state;
}

/**
 * How old a report gets before its numbers are stale, from a Mac that's asleep, off or offline: the Mac says how long it
 * lets go by between reports (30 seconds while a run goes, 10 minutes while none does), and it's stale half as long
 * again after that in a run (45 seconds), twice that otherwise (20 minutes). A Mac from before it said so went 2 minutes
 * between reports in a run, and otherwise sent nothing unless something changed.
 */
export function macStaleAfter({ running, every }: { running: boolean; every?: number | null }) {
  if (!every) return running ? 4 * 60_000 : Number.POSITIVE_INFINITY;
  return running ? every * 1.5 : every * 2;
}

/** Network speed in the unit an internet plan states it in. */
export function formatRate(bytesPerSecond: number) {
  const mbit = (bytesPerSecond * 8) / 1e6;
  return `${mbit.toFixed(mbit < 10 ? 1 : 0)} Mbit/s`;
}
export function formatDuration(seconds: number) {
  if (seconds < 60) return "under a minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}
/** Everything paused from the Footage tab (footage.ts), since when. */
export interface Paused {
  since: number;
}
/** That, in a line. */
export const pausedText = ({ since }: Paused) => `Paused by you · since ${formatWhen(since)}`;

/** A time by the clock, with its day when it isn't today: "14:05", "21 Nov, 14:05". */
export const formatWhen = (ms: number) => momentLabel(ms, { today: true });
