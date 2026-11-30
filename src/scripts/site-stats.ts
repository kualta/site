// Tells the site's stats about each page view: once when it opens, and again with how long it was looked at, how far
// it was scrolled, whether it was touched, and how much of each video was played, whenever it's hidden or left.
// Videos count when they, or something around them, carry data-stats-video="kind:rkey"; previews don't.

import { STATS_PATH, type Watch, type WatchKind, watchKinds } from "@/lib/stats/hit";

interface Playing extends Watch {
  elements: Set<HTMLVideoElement>;
}
interface View {
  id: string;
  path: string;
  /** milliseconds visible before the current stretch */
  seen: number;
  visibleSince: number | null;
  depth: number;
  interacted: boolean;
  /** how far a mouse has moved, which counts as touching the page past a twitch */
  moved: number;
  watches: Map<string, Playing>;
  /** what was last sent, so an unchanged view isn't sent again */
  sent: string;
}

const MOVED_ENOUGH = 40;
/** A jump in playback longer than this between two updates is a seek, not watching. */
const MAX_STEP = 2.5;

let current: View | undefined;
/** The first page this browser tab opened, which alone carries where it came from. */
let landing = true;
const positions = new WeakMap<HTMLVideoElement, number>();

// shared with the live count, so a visitor here is the same one there
let fallbackId: string | undefined;
function visitorId(): string {
  try {
    let id = localStorage.getItem("live-visitor");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("live-visitor", id);
    }
    return id;
  } catch {
    fallbackId ??= crypto.randomUUID();
    return fallbackId;
  }
}

/** The handle the browser signed in to Bluesky with to comment, which the comments keep. */
function blueskyHandle(): string | null {
  try {
    const account = JSON.parse(localStorage.getItem("bluesky-account:v1") ?? "null");
    const handle = account?.profile?.handle;
    return typeof handle === "string" ? handle : null;
  } catch {
    return null;
  }
}

function campaign(): string | null {
  const params = new URLSearchParams(location.search);
  return params.get("utm_source") || params.get("ref") || params.get("via");
}

function scrolledTo(): number {
  const page = document.documentElement;
  const height = Math.max(page.scrollHeight, 1);
  return Math.min(100, Math.round(((window.scrollY + window.innerHeight) / height) * 100));
}

function seenSoFar(view: View): number {
  return view.seen + (view.visibleSince === null ? 0 : Date.now() - view.visibleSince);
}

function covered(video: HTMLVideoElement): number {
  let total = 0;
  for (let index = 0; index < video.played.length; index++)
    total += video.played.end(index) - video.played.start(index);
  return total;
}

function send(view: View, opening: boolean) {
  for (const watch of view.watches.values())
    for (const element of watch.elements) {
      watch.covered = Math.max(watch.covered, covered(element));
      if (Number.isFinite(element.duration) && element.duration > 0) watch.duration = element.duration;
    }
  const interacted =
    view.interacted ||
    Boolean((navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive);
  const measured = {
    seen: Math.round(seenSoFar(view) / 1000) * 1000,
    depth: view.depth,
    interacted,
    watches: [...view.watches.values()].map(({ elements: _, ...watch }) => ({
      ...watch,
      played: Math.round(watch.played * 10) / 10,
      covered: Math.round(watch.covered * 10) / 10,
    })),
  };
  const signature = JSON.stringify(measured);
  if (!opening && signature === view.sent) return;
  view.sent = signature;
  const body = JSON.stringify({
    view: view.id,
    visitor: visitorId(),
    path: view.path,
    referrer: opening && landing ? document.referrer || null : null,
    campaign: opening && landing ? campaign() : null,
    screen: `${screen.width}x${screen.height}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    language: navigator.language,
    languages: navigator.languages?.length ?? (navigator.language ? 1 : 0),
    webdriver: navigator.webdriver === true,
    bluesky: blueskyHandle(),
    ...measured,
  });
  if (opening) landing = false;
  try {
    if (navigator.sendBeacon?.(STATS_PATH, body)) return;
  } catch {}
  void fetch(STATS_PATH, { method: "POST", body, keepalive: true }).catch(() => {});
}

function open() {
  if (current) leave();
  current = {
    id: crypto.randomUUID(),
    path: location.pathname,
    seen: 0,
    visibleSince: document.visibilityState === "visible" ? Date.now() : null,
    depth: scrolledTo(),
    interacted: false,
    moved: 0,
    watches: new Map(),
    sent: "",
  };
  send(current, true);
}

function leave() {
  if (current) send(current, false);
  current = undefined;
}

function touched(event: Event) {
  if (current && event.isTrusted) current.interacted = true;
}

function watchOf(video: HTMLVideoElement): Playing | undefined {
  if (!current) return;
  const tag = video.closest<HTMLElement>("[data-stats-video]")?.dataset.statsVideo ?? "";
  const [kind, rkey] = tag.split(":");
  if (!rkey || !watchKinds.includes(kind as WatchKind)) return;
  const key = `${kind}:${rkey}`;
  let watch = current.watches.get(key);
  if (!watch) {
    watch = { video: rkey, kind: kind as WatchKind, played: 0, covered: 0, duration: null, elements: new Set() };
    current.watches.set(key, watch);
  }
  watch.elements.add(video);
  return watch;
}

function playback(event: Event) {
  const video = event.target;
  if (!(video instanceof HTMLVideoElement)) return;
  if (event.type === "seeking") {
    positions.delete(video);
    return;
  }
  const watch = watchOf(video);
  if (!watch) return;
  const time = video.currentTime;
  const last = positions.get(video);
  if (event.type === "timeupdate" && last !== undefined && !video.seeking) {
    const step = time - last;
    // a loop starting over, or a seek, moves it back or far ahead
    if (step > 0 && step < MAX_STEP * Math.max(video.playbackRate, 1)) watch.played += step;
  }
  positions.set(video, time);
}

let scrollFrame = 0;
function scrolled() {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    if (current) current.depth = Math.max(current.depth, scrolledTo());
  });
}

for (const type of ["pointerdown", "keydown", "touchstart", "wheel"])
  window.addEventListener(type, touched, { capture: true, passive: true });
window.addEventListener(
  "pointermove",
  (event) => {
    if (!current || !event.isTrusted || event.pointerType !== "mouse") return;
    current.moved += Math.abs(event.movementX) + Math.abs(event.movementY);
    if (current.moved > MOVED_ENOUGH) current.interacted = true;
  },
  { capture: true, passive: true },
);
for (const type of ["play", "playing", "timeupdate", "seeking", "seeked", "pause", "ended"])
  document.addEventListener(type, playback, true);
window.addEventListener("scroll", scrolled, { passive: true });

document.addEventListener("visibilitychange", () => {
  if (!current) return;
  if (document.visibilityState === "visible") {
    current.visibleSince = Date.now();
    return;
  }
  current.seen = seenSoFar(current);
  current.visibleSince = null;
  send(current, false);
});
window.addEventListener("pagehide", () => current && send(current, false));
// a page opened from the back-forward cache is a view again
window.addEventListener("pageshow", (event) => {
  if (event.persisted) open();
});
// The first page opens here, whether the router's first page-load comes before this script or after it; each page
// swapped in after that opens on its own page-load.
let swapped = false;
document.addEventListener("astro:before-swap", () => {
  leave();
  swapped = true;
});
document.addEventListener("astro:page-load", () => {
  if (current && !swapped) return;
  swapped = false;
  open();
});
open();
