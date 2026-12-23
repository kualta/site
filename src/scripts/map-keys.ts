import { navigate } from "astro:transitions/client";
import { neighbour, roomAt, type Way } from "@/lib/site-map";
import { isForPage, wayOf } from "./keys";

/**
 * The keys that move around the site as a map. The home page and the articles take the arrows and hjkl themselves;
 * here is what is left: scrolling with j and k, stepping between the pages that stand alone, and M for the map.
 */
const HOLD_PX = 48;
/** these use the arrows for themselves while they have the focus */
const OWN_ARROWS = "video, audio, [role='slider'], [role='tablist'], [role='menu'], [role='listbox']";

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

/** The page has no screens of its own in this direction, so the way leads to another page. */
function leadsOut(way: Way): boolean {
  if (document.querySelector("[data-article-page]")) return false;
  if (!document.querySelector("[data-screens]")) return true;
  return document.documentElement.dataset.screen === "links" && (way === "left" || way === "right");
}

function move(event: KeyboardEvent, way: Way): void {
  if (!isForPage(event)) return;
  if (event.target instanceof Element && event.target.closest(OWN_ARROWS)) return;
  const room = roomAt(location.pathname);
  // the record player and the shorts have their own use for every one of these
  if (!room || room.name === "music") return;
  const next = leadsOut(way) && !event.repeat && atEnd(way) ? neighbour(room, way) : undefined;
  if (next) void navigate(next.path);
  else if ((way === "up" || way === "down") && !event.key.startsWith("Arrow") && !location.pathname.startsWith("/videos/"))
    scroll(way, event.repeat);
}

window.addEventListener("keydown", (event) => {
  if (location.hostname.startsWith("post.")) return;
  const way = wayOf(event);
  if (way) {
    // measured before the browser scrolls for an arrow, and acted on once everything else has had its turn at the key
    const reached = atEnd(way);
    setTimeout(() => (reached || !event.key.startsWith("Arrow")) && move(event, way));
    return;
  }

  if (event.key.toLowerCase() !== "m" || event.repeat || !isForPage(event)) return;
  const room = roomAt(location.pathname);
  // M mutes the record player
  if (!room || room.name === "music") return;
  event.preventDefault();
  void import("./site-map").then(({ openMap }) => openMap());
});
