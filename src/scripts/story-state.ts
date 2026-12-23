/** A story as a page hands it over: what `Story` in lib/videos holds. */
export interface ViewerStory {
  rkey: string;
  url: string;
  date: string;
  kind: "photo" | "video";
  src: string;
  thumbnail?: string;
  alt: string;
  width: number;
  height: number;
}
/** Whose stories they are, for the viewer's header. */
export interface StoryAuthor {
  name: string;
  avatar?: string;
}

const SEEN_KEY = "stories-seen";

let watched: Set<string> | undefined;

/** The stories this browser has watched, read once a page. */
function seen(): Set<string> {
  if (watched) return watched;
  try {
    const list: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    watched = new Set(Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : []);
  } catch {
    watched = new Set();
  }
  return watched;
}

/** Whether every one of these has been watched here; a ring then turns grey, as on Instagram. */
function allSeen(stories: { rkey: string }[]): boolean {
  const list = seen();
  return stories.every((story) => list.has(story.rkey));
}

/** Notes a story as watched and tells every ring on the page. */
export function markSeen(rkey: string): void {
  const list = seen();
  if (list.has(rkey)) return;
  list.add(rkey);
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...list].slice(-2000)));
  } catch {}
  document.dispatchEvent(new CustomEvent("stories:seen"));
}

/** How a ring around these stories looks: colored with one left to watch here, grey once all are, none without any. */
export function ringState(stories: { rkey: string }[]): "none" | "seen" | "unseen" {
  if (!stories.length) return "none";
  return allSeen(stories) ? "seen" : "unseen";
}

/** The story a group opens on: its first not watched yet, or its first once all have been. */
export function firstToShow<T extends { rkey: string }>(stories: T[]): T | undefined {
  return stories.find((story) => !seen().has(story.rkey)) ?? stories[0];
}

const dayLabel = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const yearLabel = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "Nov 16, 13:40": the date and time written in the story, on the clock it was posted with. */
export function storyTime(date: string): string {
  const day = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(day.getTime()) ? "" : `${dayLabel.format(day)}, ${date.slice(11, 16)}`;
}

/**
 * When a story went up, as Instagram writes it: now, 12m or 5h within a day, and after that its date on the clock it
 * was posted with, Jul 14, with the year when it isn't this one.
 */
export function storyWhen(date: string, now = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - Date.parse(date)) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  const day = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  return (day.getUTCFullYear() === new Date(now).getFullYear() ? dayLabel : yearLabel).format(day);
}
