import { onward, roomAt, type Way } from "@/lib/site-map";
import { isForPage, wayOf } from "./keys";
import { travel } from "./map-slide";
import { followWheel, onSwipe, OWN_MOVES } from "./sideways-swipe";
import { followVerticalStops } from "./vertical-stops";
import { warmAround } from "./warm-pages";

/**
 * Moving around the map from a page that stands alone, by key, swipe or finger, all to wherever its corridors lead.
 * The home page and the articles have more to look after and do this themselves. Here too are j and k, which scroll,
 * and M, which unrolls the map.
 */
const HOLD_PX = 48;
/** the page has settled by now, and what is next to it can be fetched */
const IDLE_MS = 800;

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
  else if (isLetter && (way === "up" || way === "down")) scroll(way, event.repeat);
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
  const next = (direction: number) => onward(location.pathname, direction < 0 ? "left" : "right");
  onSwipe({
    area: document.body,
    drag: (direction) => (next(direction) ? pageContents() : undefined),
    step(direction) {
      const room = next(direction);
      if (room) void travel(room.path);
    },
    signal,
  });
}

window.addEventListener("wheel", followWheel, { passive: false });

document.addEventListener("astro:page-load", () => {
  if (!standsAlone() || isMusic()) return;
  const listeners = new AbortController();
  followSwipes(listeners.signal);
  document.addEventListener("astro:before-swap", () => listeners.abort(), { once: true });
  if (!roomAt(location.pathname)) return;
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
      release();
    },
    { once: true },
  );
});
