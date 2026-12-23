import { onward, roomAround, roomAt, type Way } from "@/lib/site-map";
import { isForPage, wayOf } from "./keys";
import { travel } from "./map-slide";
import { followDrag } from "./sideways-drag";
import { onSwipe, scrollsSideways } from "./sideways-swipe";
import { EDITABLE, followVerticalStops } from "./vertical-stops";
import { warmAround } from "./warm-pages";

/**
 * Moving around the map from a page that stands alone, by key, swipe or finger, all to wherever its corridors lead.
 * The home page and the articles have more to look after and do this themselves. Here too are j and k, which scroll,
 * and M, which unrolls the map.
 */
const HOLD_PX = 48;
/** the page has settled by now, and what is next to it can be fetched */
const IDLE_MS = 800;
/** these use the arrows and drags for themselves */
const OWN_MOVES = "video, audio, [role='slider'], [role='tablist'], [role='menu'], [role='listbox']";

const standsAlone = () => !document.querySelector("[data-screens], [data-article-page]");
/** the record player has its own use for nearly every key */
const isMusic = () => roomAt(location.pathname)?.name === "music";

function atEnd(way: Way): boolean {
  if (way === "up") return window.scrollY <= 1;
  if (way === "down") return window.scrollY >= document.documentElement.scrollHeight - innerHeight - 1;
  return true;
}

function scroll(way: "up" | "down", held: boolean): void {
  const sign = way === "up" ? -1 : 1;
  const smooth = !held && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollBy({ top: sign * (held ? HOLD_PX : innerHeight * 0.3), behavior: smooth ? "smooth" : "instant" });
}

function press(event: KeyboardEvent, way: Way, reached: boolean): void {
  if (!isForPage(event) || isMusic() || !roomAt(location.pathname)) return;
  if (event.target instanceof Element && event.target.closest(OWN_MOVES)) return;
  const next = standsAlone() && !event.repeat && reached ? onward(location.pathname, way) : undefined;
  const isLetter = !event.key.startsWith("Arrow");
  if (next) travel(next.path, true);
  // the shorts move on to the next one with these
  else if (isLetter && (way === "up" || way === "down") && roomAround(location.pathname)?.name !== "videos")
    scroll(way, event.repeat);
}

window.addEventListener("keydown", (event) => {
  if (location.hostname.startsWith("post.")) return;
  const way = wayOf(event);
  if (way) {
    // measured before the browser scrolls for an arrow, and acted on once everything else has had its turn at the key
    const reached = atEnd(way);
    setTimeout(() => press(event, way, reached));
    return;
  }

  if (event.key.toLowerCase() !== "m" || event.repeat || !isForPage(event)) return;
  if (!roomAt(location.pathname) || isMusic()) return;
  event.preventDefault();
  void import("./site-map").then(({ openMap }) => openMap());
});

/** What a finger pulls aside: the page itself, without the player that outlives it. */
function pageContents(): HTMLElement[] {
  const contents = [...document.querySelectorAll<HTMLElement>("main > :not([data-astro-transition-persist])")];
  // an island has no box of its own to move
  return contents.flatMap((element) =>
    element.localName === "astro-island" ? ([...element.children] as HTMLElement[]) : [element],
  );
}

function followSwipes(signal: AbortSignal): void {
  const leadTo = (way: Way) => onward(location.pathname, way);
  const wayTo = (direction: number): Way => (direction < 0 ? "left" : "right");
  const go = (way: Way) => {
    const next = leadTo(way);
    if (next) travel(next.path);
  };
  onSwipe({
    area: document.body,
    leads: (direction) => leadTo(wayTo(direction)) !== undefined,
    step: (direction) => go(wayTo(direction)),
    signal,
  });
  for (const way of ["left", "right"] as const) {
    if (!leadTo(way)) continue;
    followDrag({
      // the page to the left comes in as the finger pulls to the right
      direction: way === "left" ? 1 : -1,
      moving: pageContents(),
      starts: (target) =>
        !target.closest(EDITABLE) && !target.closest(OWN_MOVES) && !scrollsSideways(target, document.body),
      go: () => go(way),
      signal,
    });
  }
}

document.addEventListener("astro:page-load", () => {
  if (!standsAlone() || !roomAt(location.pathname) || isMusic()) return;
  const listeners = new AbortController();
  followSwipes(listeners.signal);
  const release = followVerticalStops<Way | undefined>({
    crossing(direction) {
      const way = direction < 0 ? "up" : "down";
      const next = atEnd(way) && onward(location.pathname, way);
      return next ? { from: undefined, to: way, fresh: true } : undefined;
    },
    go(way) {
      const next = way && onward(location.pathname, way);
      if (next) void travel(next.path);
    },
  });
  const idle = window.setTimeout(() => warmAround(location.pathname), IDLE_MS);
  document.addEventListener(
    "astro:before-swap",
    () => {
      window.clearTimeout(idle);
      listeners.abort();
      release();
    },
    { once: true },
  );
});
