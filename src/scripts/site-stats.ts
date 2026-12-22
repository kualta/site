// Tells the site's stats about each page view: once when it opens, and again whenever it's hidden or left, with how
// long it was looked at and how long someone was at it, how far it was scrolled and, on a post, how far through the
// post, whether it was touched, how much of each video and track was played, and which projects and outbound links were clicked.
// Media count when they, or something around them, carry data-stats-media="kind:id" (video, short, story or track);
// previews don't. A post's text carries data-stats-article, and a project's links data-stats-click="project:name".
// Once a view has been sent, the utm_ tags the address arrived with are taken out of the address bar, without a reload.

import {
  type Click,
  type ClickKind,
  MAX_CLICKS,
  MAX_WATCHES,
  outboundTarget,
  STATS_PATH,
  type Watch,
  type WatchKind,
  watchKinds,
  withoutCampaignTags,
} from "@/lib/stats/hit";

interface Playing extends Watch {
  elements: Set<HTMLMediaElement>;
}
interface View {
  id: string;
  path: string;
  /** milliseconds visible before the current stretch */
  seen: number;
  visibleSince: number | null;
  /** milliseconds someone was at the page, up to the last time they did anything */
  active: number;
  lastActive: number;
  depth: number;
  /** a post's text, and how far through it the reader got */
  article: HTMLElement | null;
  progress: number | null;
  words: number | null;
  interacted: boolean;
  /** how far a mouse has moved, which counts as touching the page past a twitch */
  moved: number;
  watches: Map<string, Playing>;
  clicks: Map<string, Click>;
  /** what was last sent, so an unchanged view isn't sent again */
  sent: string;
}

const MOVED_ENOUGH = 40;
/** A jump in playback longer than this between two updates is a seek, not watching. */
const MAX_STEP = 2.5;
/** A pause between two things someone does counts as reading for up to this long, and no longer. */
const IDLE_MS = 30_000;

let current: View | undefined;
/** The first page this browser tab opened, which alone carries where it came from. */
let landing = true;
const positions = new WeakMap<HTMLMediaElement, number>();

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

/** The campaign the address was tagged with: its source, and its utm_medium and utm_content when it has them. */
function campaign(): { campaign: string | null; medium: string | null; content: string | null } {
  const params = new URLSearchParams(location.search);
  return {
    campaign: params.get("utm_source") || params.get("ref") || params.get("via"),
    medium: params.get("utm_medium"),
    content: params.get("utm_content"),
  };
}

function scrolledTo(): number {
  const page = document.documentElement;
  const height = Math.max(page.scrollHeight, 1);
  return Math.min(100, Math.round(((window.scrollY + window.innerHeight) / height) * 100));
}

/** How much of a post's text has come into the window, in percent. */
function readTo(article: HTMLElement): number {
  const box = article.getBoundingClientRect();
  if (box.height <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round(((window.innerHeight - box.top) / box.height) * 100)));
}

function seenSoFar(view: View): number {
  return view.seen + (view.visibleSince === null ? 0 : Date.now() - view.visibleSince);
}

/** Counts the time since someone last did anything, up to a pause's worth, while the page is in view. */
function engage(view: View, at = Date.now()) {
  if (view.visibleSince === null) return;
  view.active += Math.min(at - view.lastActive, IDLE_MS);
  view.lastActive = at;
}
function activeSoFar(view: View): number {
  return view.active + (view.visibleSince === null ? 0 : Math.min(Date.now() - view.lastActive, IDLE_MS));
}

/** The kind and id a player is tagged with, such as "track:dreaming"; a shared player's changes with what it plays. */
function tagOf(media: HTMLMediaElement): string {
  return media.closest<HTMLElement>("[data-stats-media]")?.dataset.statsMedia ?? "";
}

function covered(media: HTMLMediaElement): number {
  let total = 0;
  for (let index = 0; index < media.played.length; index++)
    total += media.played.end(index) - media.played.start(index);
  return total;
}

function send(view: View, opening: boolean) {
  for (const [key, watch] of view.watches)
    for (const element of watch.elements) {
      // a player that has moved on to something else no longer speaks for this
      if (tagOf(element) !== key) continue;
      watch.covered = Math.max(watch.covered, covered(element));
      if (Number.isFinite(element.duration) && element.duration > 0) watch.duration = element.duration;
    }
  const interacted =
    view.interacted ||
    Boolean((navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive);
  const measured = {
    seen: Math.round(seenSoFar(view) / 1000) * 1000,
    active: Math.round(activeSoFar(view) / 1000) * 1000,
    depth: view.depth,
    progress: view.progress,
    words: view.words,
    interacted,
    watches: [...view.watches.values()].slice(0, MAX_WATCHES).map(({ elements: _, ...watch }) => ({
      ...watch,
      played: Math.round(watch.played * 10) / 10,
      covered: Math.round(watch.covered * 10) / 10,
    })),
    clicks: [...view.clicks.values()],
  };
  const signature = JSON.stringify(measured);
  if (!opening && signature === view.sent) return;
  view.sent = signature;
  const body = JSON.stringify({
    view: view.id,
    visitor: visitorId(),
    path: view.path,
    referrer: opening && landing ? document.referrer || null : null,
    ...(opening && landing ? campaign() : { campaign: null, medium: null, content: null }),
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

/** Clean the address once the view that carries its campaign has gone out, keeping the router's own history state. */
function dropCampaignTags() {
  const clean = withoutCampaignTags(location.href);
  if (clean === null) return;
  try {
    history.replaceState(history.state, "", clean);
  } catch {}
}

function open() {
  if (current) leave();
  const now = Date.now();
  const article = document.querySelector<HTMLElement>("[data-stats-article]");
  current = {
    id: crypto.randomUUID(),
    path: location.pathname,
    seen: 0,
    visibleSince: document.visibilityState === "visible" ? now : null,
    active: 0,
    lastActive: now,
    depth: scrolledTo(),
    article,
    progress: article ? readTo(article) : null,
    words: article ? article.innerText.split(/\s+/).filter(Boolean).length : null,
    interacted: false,
    moved: 0,
    watches: new Map(),
    clicks: new Map(),
    sent: "",
  };
  send(current, true);
  // only now: the opening send above is what reads the utm_ tags from the address
  dropCampaignTags();
}

function leave() {
  if (current) send(current, false);
  current = undefined;
}

function touched(event: Event) {
  if (!current || !event.isTrusted) return;
  current.interacted = true;
  engage(current);
}

function watchOf(media: HTMLMediaElement): Playing | undefined {
  if (!current) return;
  const key = tagOf(media);
  const [kind, id] = key.split(":");
  if (!id || !watchKinds.includes(kind as WatchKind)) return;
  let watch = current.watches.get(key);
  if (!watch) {
    watch = { video: id, kind: kind as WatchKind, played: 0, covered: 0, duration: null, elements: new Set() };
    current.watches.set(key, watch);
  }
  watch.elements.add(media);
  return watch;
}

function playback(event: Event) {
  const media = event.target;
  if (!(media instanceof HTMLMediaElement)) return;
  if (event.type === "seeking") {
    positions.delete(media);
    return;
  }
  const watch = watchOf(media);
  if (!watch) return;
  const time = media.currentTime;
  const last = positions.get(media);
  if (event.type === "timeupdate" && last !== undefined && !media.seeking) {
    const step = time - last;
    // a loop starting over, a new track, or a seek moves it back or far ahead
    if (step > 0 && step < MAX_STEP * Math.max(media.playbackRate, 1)) watch.played += step;
  }
  positions.set(media, time);
}

function countClick(view: View, kind: ClickKind, target: string) {
  const key = `${kind}:${target}`;
  const click = view.clicks.get(key);
  if (click) click.count += 1;
  else if (view.clicks.size < MAX_CLICKS) view.clicks.set(key, { kind, target, count: 1 });
}

/** A project's link can also lead off site. Count it once in each breakdown. */
function clicked(event: MouseEvent) {
  if (!current || !event.isTrusted || (event.type === "auxclick" && event.button !== 1)) return;
  if (!(event.target instanceof Element)) return;
  const tagged = event.target.closest<HTMLElement>("[data-stats-click]");
  const [kind, project] = (tagged?.dataset.statsClick ?? "").split(":");
  if (kind === "project" && project) countClick(current, "project", project);
  const link = event.target.closest("a[href], area[href]");
  if (!(link instanceof HTMLAnchorElement || link instanceof HTMLAreaElement)) return;
  const target = outboundTarget(link.href, location.hostname);
  if (target) countClick(current, "outbound", target);
}

let scrollFrame = 0;
function scrolled() {
  if (current) engage(current);
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    if (!current) return;
    current.depth = Math.max(current.depth, scrolledTo());
    if (current.article?.isConnected) current.progress = Math.max(current.progress ?? 0, readTo(current.article));
  });
}

for (const type of ["pointerdown", "keydown", "touchstart", "wheel"])
  window.addEventListener(type, touched, { capture: true, passive: true });
window.addEventListener(
  "pointermove",
  (event) => {
    if (!current || !event.isTrusted || event.pointerType !== "mouse") return;
    engage(current);
    current.moved += Math.abs(event.movementX) + Math.abs(event.movementY);
    if (current.moved > MOVED_ENOUGH) current.interacted = true;
  },
  { capture: true, passive: true },
);
for (const type of ["play", "playing", "timeupdate", "seeking", "seeked", "pause", "ended"])
  document.addEventListener(type, playback, true);
document.addEventListener("click", clicked, true);
document.addEventListener("auxclick", clicked, true);
window.addEventListener("scroll", scrolled, { passive: true });

document.addEventListener("visibilitychange", () => {
  if (!current) return;
  if (document.visibilityState === "visible") {
    current.visibleSince = Date.now();
    current.lastActive = current.visibleSince;
    return;
  }
  engage(current);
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
// sliding to one of the home page's side screens opens it as a page of its own
document.addEventListener("screens:change", open);
