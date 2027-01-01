import { navigate } from "astro:transitions/client";
import { headingBetween, type Point, roomAround, roomAt, routeBetween } from "@/lib/site-map";
import { loadStyles, parsePage, warmedPage, warmPage } from "./warm-pages";

/**
 * Every trip on the site's map walks its corridors, one straight leg after another. The home page holds the rooms in
 * the middle and scrolls between them; the pages that stand alone each open off one of those, with a slide drawn in
 * globals.css along --map-x and --map-y. So a trip is a walk through the home page to the right door, a slide through
 * it, or a slide and then a walk, and it is one entry in the tab's history however far it goes.
 */
interface Slide extends Point {
  /** let go of by a finger, the page is already on its way */
  thrown: boolean;
}

/** What the home page can do for a trip while it is open. */
export interface Home {
  /** Passes through the rooms in order. One that is on its way out keeps the address it is being left at. */
  walk(stops: string[], options?: { withFocus?: boolean; leaving?: AbortSignal }): Promise<unknown>;
}

/** A trip that has come in by a door of the home page, and how much further it goes. */
export interface Arrival {
  /** the first room it comes to, where the home page opens */
  door: string;
  /** the rooms after that */
  stops: string[];
  /** how far down the page was being read, when this is a way back */
  top: number;
  /** the door has been slid through */
  entered: Promise<unknown>;
}

const root = document.documentElement;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** whether an address is one of the home page's */
const isHome = (path: string) => roomAt(path)?.home === true && !roomAround(path);

/** where the reader is; on the way back or forward, `location` has moved on before the router says so */
let here = location.pathname;
let home: Home | undefined;
let drawn: Slide | undefined;
let arrival: Arrival | undefined;
/** how far down the page that is being left was scrolled */
let leftFrom = 0;
/** the history entry as it was before a walk to the door scrolled the page */
let leftAt: unknown;
/** the browser has already animated this step through the history itself, as a phone does for a swipe from its edge */
let animated = false;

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

/** The home page offers itself for as long as it is open, and is told of a trip that is still on its way in. */
export function openHome(page: Home, signal: AbortSignal): Arrival | undefined {
  home = page;
  signal.addEventListener("abort", () => {
    if (home === page) home = undefined;
  });
  const coming = arrival;
  arrival = undefined;
  delete root.dataset.door;
  return coming;
}

/** Goes to a room, or a page in one, from wherever this is. */
export async function travel(path: string, withFocus = false): Promise<unknown> {
  // a page opened from there may know the way back to it as it was
  if (!document.dispatchEvent(new CustomEvent("map:travel", { cancelable: true, detail: path }))) return undefined;
  const route = routeBetween(location.pathname, path);
  // a record is left to the router, which the shelf takes it from
  if (home && isHome(path) && roomAt(path)?.path === path) return home.walk(route, { withFocus });
  warmPage(path);
  const hub = home || isHome(path) || reducedMotion() ? undefined : route.slice(0, -1).findLast(isHome);
  if (!hub) return navigate(path);
  // from one page that stands alone to another, by way of the home page
  const reached = new Promise((done) => document.addEventListener("map:arrived", done, { once: true }));
  await navigate(hub);
  await reached;
  if (location.pathname === hub) await navigate(path, { history: "replace" });
}

/** Names the room being read in the address bar, without a trip. */
export function moveAddress(path: string): void {
  here = path;
  // the router keeps its own state on the entry, so replace the URL and nothing else
  history.replaceState(history.state, "", path + location.search);
  document.dispatchEvent(new Event("map:address"));
}

window.addEventListener("popstate", (event) => (animated = event.hasUAVisualTransition === true), { capture: true });

document.addEventListener("astro:before-preparation", (event) => {
  const { to } = event;
  const back = event.navigationType === "traverse";
  const from = back ? here : location.pathname;
  const route = routeBetween(from, to.pathname);
  const walks = !reducedMotion() && !(back && animated);
  const thrown = root.dataset.pageDrag !== undefined;
  arrival = undefined;
  if (drawn) clear(drawn);

  // the legs before the door are walked while the next page loads, and those after it once it is here
  const before = walks && home ? route.slice(0, -1) : [];
  const enters = !home && isHome(to.pathname);
  const after = walks ? route.slice(1) : [];
  const heading = home
    ? headingBetween(route.at(-2) ?? from, to.pathname)
    : headingBetween(from, enters ? route[0] : to.pathname);
  // two pages with the home page between them, which only the browser's own buttons go straight between
  const direct = heading && heading.x && heading.y ? { ...heading, y: 0 } : heading;

  const entry = history.state;
  leftAt = before.length ? entry : undefined;
  const ready = event.formData ? undefined : warmedPage(to);
  const load = event.loader;
  async function loadPage(): Promise<void> {
    const html = await ready;
    if (!html) return load();
    const page = parsePage(html);
    await loadStyles(page);
    event.newDocument = page;
  }
  event.loader = async () => {
    await Promise.all([loadPage(), before.length ? home?.walk(before, { leaving: event.signal }) : undefined]);
    if (event.signal.aborted) return;
    if (direct) draw({ ...direct, thrown });
    if (enters) arrival = { door: route[0], stops: after, top: back ? (entry?.scrollY ?? 0) : 0, entered: Promise.resolve() };
  };
});

document.addEventListener("astro:before-swap", (event) => {
  const slide = drawn;
  leftFrom = window.scrollY;
  const door = arrival?.stops.length ? arrival.door : undefined;
  if (arrival) arrival.entered = event.viewTransition.finished.catch(() => undefined);
  const swap = event.swap;
  event.swap = () => {
    // the router notes every rest of the walk as the place the page was left at, and moves on right after this
    if (leftAt) history.replaceState(leftAt, "");
    leftAt = undefined;
    swap();
    // the swap takes the new page's attributes, and the slide is drawn after it
    if (slide) draw(slide);
    if (door) root.dataset.door = door;
    // a smooth scroll to a restored place would still be running as the page slides in
    root.style.scrollBehavior = "auto";
  };
  if (slide) void event.viewTransition.finished.finally(() => clear(slide));
});

document.addEventListener("astro:after-swap", () => {
  here = location.pathname;
  root.style.setProperty("--page-shift", String(leftFrom - window.scrollY));
  root.style.scrollBehavior = "";
});
