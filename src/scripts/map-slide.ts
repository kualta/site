import { navigate } from "astro:transitions/client";
import { headingBetween, type Point } from "@/lib/site-map";
import { loadStyles, parsePage, warmedPage } from "./warm-pages";

/**
 * Every trip on the site's map, whichever page it starts from: the view slides the way the other room lies, drawn in
 * globals.css along --map-x and --map-y. Nothing here knows any page; the heading comes from the map alone.
 */
interface Slide extends Point {
  /** let go of by a finger, the page is already on its way */
  thrown: boolean;
}

const root = document.documentElement;

/** where the reader is; on the way back or forward, `location` has moved on before the router says so */
let here = location.pathname;
let drawn: Slide | undefined;

function draw(slide: Slide): void {
  drawn = slide;
  root.dataset.slide = slide.thrown ? "thrown" : "";
  root.style.setProperty("--map-x", String(slide.x));
  root.style.setProperty("--map-y", String(slide.y));
}

function clear(slide: Slide): void {
  // another trip may have set out before this one ended
  if (drawn !== slide) return;
  drawn = undefined;
  delete root.dataset.slide;
  root.style.removeProperty("--map-x");
  root.style.removeProperty("--map-y");
}

/** Goes to a room or a page. A page that holds the room itself, as the home page does several, takes the trip over. */
export function travel(path: string, withFocus = false): void {
  const event = new CustomEvent("map:travel", { detail: { path, withFocus }, cancelable: true });
  if (document.dispatchEvent(event)) void navigate(path);
}

/** Names the room being read in the address bar, without a trip. */
export function moveAddress(path: string): void {
  here = path;
  // the router keeps its own state on the entry, so replace the URL and nothing else
  history.replaceState(history.state, "", path + location.search);
}

/** Slides between two rooms of one page; `place` puts the page at the other one, all at once. */
export function slideWithin(from: string, to: string, place: () => void): void {
  const heading = headingBetween(from, to);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!heading || still || !document.startViewTransition) {
    place();
    return;
  }
  const slide = { ...heading, thrown: false };
  draw(slide);
  void document.startViewTransition(place).finished.finally(() => clear(slide));
}

document.addEventListener("astro:before-preparation", (event) => {
  const from = event.navigationType === "traverse" ? here : location.pathname;
  const heading = headingBetween(from, event.to.pathname);
  if (heading) draw({ ...heading, thrown: root.dataset.pageDrag !== undefined });
  else if (drawn) clear(drawn);

  const ready = event.formData ? undefined : warmedPage(event.to);
  if (!ready) return;
  const load = event.loader;
  event.loader = async () => {
    const html = await ready;
    if (!html) return load();
    const page = parsePage(html);
    await loadStyles(page);
    event.newDocument = page;
  };
});

document.addEventListener("astro:before-swap", (event) => {
  const slide = drawn;
  const swap = event.swap;
  event.swap = () => {
    swap();
    // the swap takes the new page's attributes, and the slide is drawn after it
    if (slide) draw(slide);
    // a smooth scroll to a restored place would still be running as the page slides in
    root.style.scrollBehavior = "auto";
  };
  if (slide) void event.viewTransition.finished.finally(() => clear(slide));
});

document.addEventListener("astro:after-swap", () => {
  here = location.pathname;
  root.style.scrollBehavior = "";
});
