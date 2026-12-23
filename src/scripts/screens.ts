import { columnAt, columnPath, type FeedColumn, readFeedColumn } from "@/lib/activity/articles";
import { neighbour, onward, roomAround, roomAt, type Way, WAYS } from "@/lib/site-map";
import { isForPage, wayOf } from "./keys";
import { moveAddress, slideWithin, travel } from "./map-slide";
import { followDrag } from "./sideways-drag";
import { onSwipe, scrollsSideways } from "./sideways-swipe";
import { EDITABLE, followVerticalStops, type Stop } from "./vertical-stops";
import { warmAround } from "./warm-pages";

/**
 * The home page is a small map: projects to the left of the name, music to the
 * right, the links above, the feed below. The address bar names the screen being read, and each
 * of those addresses is a real page that opens the same map at that screen.
 */
type Screen = "projects" | "home" | "links" | "music";
/** What is side by side; the links share the middle column with the name. */
const COLUMNS = ["projects", "home", "music"] as const;

/** The player names the tab after its record once the music screen is open. */
const TITLES: Record<string, string> = {
  "/links": "contacts - kualta",
  "/projects": "projects - kualta",
  "/code": "code - kualta",
  "/posts": "posts - kualta",
  "/music": "music - kualta",
};

const MUSIC_PATH = /^\/music(?:\/|$)/;
const LINKS_PATH = /^\/(?:links|contacts|socials)$/;

/** Which screen each room of the map is; the rest of the page's rooms are columns of the feed. */
const SCREENS: Record<string, Screen> = { projects: "projects", kualta: "home", contacts: "links", music: "music" };

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function setupScreens(map: HTMLElement, deck: HTMLElement, feed: HTMLElement): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const panels = [...map.querySelectorAll<HTMLElement>("[data-screen-panel]")];
  const nameOf = (panel: HTMLElement) => panel.dataset.screenPanel as Screen;
  const feedTop = () => Math.round(feed.getBoundingClientRect().top + window.scrollY);

  function inView(): Screen {
    const column = COLUMNS[Math.round(map.scrollLeft / Math.max(1, map.clientWidth))] ?? "home";
    // the deck runs from the bottom up, so the links are at negative offsets
    return column === "home" && deck.scrollTop < -deck.clientHeight / 2 ? "links" : column;
  }

  let current = inView();
  /** the exact address a followed link asked for, such as one record's */
  let requested: string | undefined;
  let focusOnArrival = false;

  function address(): string {
    if (current === "projects") return "/projects";
    if (current === "music") return requested ?? (MUSIC_PATH.test(location.pathname) ? location.pathname : "/music");
    if (current === "links") return LINKS_PATH.test(location.pathname) ? location.pathname : "/links";
    if (feed.getBoundingClientRect().top > innerHeight / 2) return "/";
    return columnPath(readFeedColumn(feed.querySelector<HTMLElement>("[data-feed-column]")?.dataset.feedColumn));
  }

  function syncAddress(): void {
    const path = address();
    if (location.pathname === path) return;
    moveAddress(path);
    document.title = TITLES[path] ?? "kualta";
  }

  /** Only the screen in view takes focus, and the page scrolls down to the feed from the name alone. */
  function settle(): void {
    document.documentElement.dataset.screen = current;
    // the contacts are the one screen with pages of their own beside them
    if (current === "links") warmAround("/links");
    for (const panel of panels) {
      // the player hides its own controls, since its mini version lives in the same panel
      if (nameOf(panel) !== "music") panel.inert = nameOf(panel) !== current;
      for (const link of panel.querySelectorAll<HTMLElement>(".screen-return")) link.inert = nameOf(panel) !== current;
    }
  }

  /** The feed under the name is always the whole of it, as the map has it. */
  function resetFeed(): void {
    if (window.scrollY <= 1) showColumn("all", true);
  }

  function follow(): void {
    const next = inView();
    if (next === current) return;
    current = next;
    settle();
    resetFeed();
    syncAddress();
    requested = undefined;
    document.dispatchEvent(new CustomEvent("screens:change"));
    if (focusOnArrival) panels.find((panel) => nameOf(panel) === current)?.focus({ preventScroll: true });
    focusOnArrival = false;
  }

  function show(screen: Screen, behavior: ScrollBehavior = reducedMotion() ? "instant" : "smooth"): void {
    const column = COLUMNS.indexOf(screen === "links" ? "home" : screen);
    map.scrollTo({ left: column * map.clientWidth, behavior });
    if (column === 1) deck.scrollTo({ top: screen === "links" ? -deck.scrollHeight : 0, behavior });
  }

  function crossing(direction: number): { from: Stop; to: Stop } | undefined {
    if (current === "links") {
      // links taller than the window scroll through to their end first
      const atEnd = deck.scrollTop >= -deck.clientHeight - 1;
      return direction > 0 && atEnd ? { from: "links", to: "home" } : undefined;
    }
    if (current !== "home") return undefined;
    if (direction > 0) return window.scrollY < feedTop() - 1 ? { from: "home", to: "feed" } : undefined;
    if (window.scrollY <= 1) return { from: "home", to: "links" };
    return window.scrollY <= feedTop() + 1 ? { from: "feed", to: "home" } : undefined;
  }

  function go(stop: Stop | Screen): void {
    window.scrollTo({ top: stop === "feed" ? feedTop() : 0, behavior: reducedMotion() ? "instant" : "smooth" });
    show(stop === "feed" ? "home" : stop);
  }

  settle();
  map.addEventListener("scroll", follow, { passive: true, signal });
  deck.addEventListener("scroll", follow, { passive: true, signal });
  window.addEventListener(
    "scroll",
    () => {
      resetFeed();
      syncAddress();
    },
    { passive: true, signal },
  );
  document.addEventListener("feed:column", syncAddress, { signal });

  function showColumn(column: FeedColumn, instant: boolean): void {
    document.dispatchEvent(new CustomEvent("feed:show", { detail: { column, instant } }));
  }

  /** Puts the page at one of its rooms all at once, since nothing scrolls or paints while a slide is being set up. */
  function place(path: string): void {
    const column = columnAt(path);
    show(column ? "home" : SCREENS[roomAt(path)?.name ?? "kualta"], "instant");
    follow();
    window.scrollTo({ top: column ? feedTop() : 0, behavior: "instant" });
    if (column) showColumn(column, true);
    syncAddress();
  }

  /**
   * Goes to a room on this page. Rooms that touch are scrolled between; the others have something else in the way, so
   * the view slides straight over to them.
   */
  function moveTo(path: string, withFocus: boolean): void {
    const from = address();
    const here = roomAt(from);
    const room = roomAt(path);
    if (!here || !room) return;
    const column = columnAt(path);
    requested = room.name === "music" ? path : undefined;
    focusOnArrival = withFocus && !column && SCREENS[room.name] !== current;
    if (column && columnAt(from)) {
      showColumn(column, false);
      return;
    }
    const touching = here === room || WAYS.some((way) => neighbour(here, way) === room);
    if (!touching || window.scrollY > feedTop() + 1) slideWithin(from, path, () => place(path));
    else if (column) go("feed");
    else go(SCREENS[room.name]);
  }

  function followLink(event: MouseEvent): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
    if (!link || link.target || link.origin !== location.origin || link.hash) return;
    if (!roomAt(link.pathname)?.home || roomAround(link.pathname)) return;
    event.preventDefault();
    // a click made from the keyboard carries its focus along
    moveTo(link.pathname, event.detail === 0);
  }

  function scrollProjects(way: Way, held: boolean): void {
    const projects = panels.find((panel) => nameOf(panel) === "projects")?.querySelector(".screen-scroll");
    const top = (way === "up" ? -1 : 1) * (held ? 48 : innerHeight * 0.3);
    projects?.scrollBy({ top, behavior: held || reducedMotion() ? "instant" : "smooth" });
  }

  function takeTrip(event: Event): void {
    const { path, withFocus } = (event as CustomEvent<{ path: string; withFocus: boolean }>).detail;
    // a record is left to the router, which the shelf takes it from
    if (roomAt(path)?.path !== path || !roomAt(path)?.home) return;
    event.preventDefault();
    moveTo(path, withFocus);
  }

  function step(way: Way, withFocus = false): void {
    const next = onward(address(), way);
    if (next) travel(next.path, withFocus);
  }

  document.addEventListener("map:travel", takeTrip, { signal });
  map.addEventListener("click", followLink, { signal });
  // the bell leads to the links, and floats outside the map
  document.querySelector<HTMLElement>(".newsletter-toggle")?.addEventListener("click", followLink, { signal });

  onSwipe({ area: map, leads: () => true, step: (direction) => step(direction < 0 ? "left" : "right"), signal });
  // the strip of screens follows a finger by itself, but the pages beside the contacts aren't in it
  for (const way of ["left", "right"] as const)
    followDrag({
      direction: way === "left" ? 1 : -1,
      moving: panels.filter((panel) => nameOf(panel) === "links"),
      starts: (target) =>
        current === "links" && map.contains(target) && !target.closest(EDITABLE) && !scrollsSideways(target, map),
      go: () => step(way),
      signal,
    });

  window.addEventListener(
    "keydown",
    (event) => {
      if (!isForPage(event)) return;
      const way = wayOf(event);
      if (window.scrollY > innerHeight / 2) {
        // from the top of the feed, up is the name
        if (way !== "up" || event.repeat || window.scrollY > feedTop() + 1) return;
        event.preventDefault();
        go("home");
        return;
      }
      if (current === "projects" && (way === "up" || way === "down")) {
        event.preventDefault();
        scrollProjects(way, event.repeat);
        return;
      }
      // the arrows already seek on the music screen, and of the letters only h is free
      const leaves = event.key === "Escape" && current !== "home";
      const next = current === "music" && event.key !== "h" ? undefined : way && onward(address(), way);
      if (!leaves && !next) return;
      event.preventDefault();
      if (!event.repeat) travel(leaves || !next ? "/" : next.path, true);
    },
    { signal },
  );

  const release = followVerticalStops({ crossing, go });
  return () => {
    release();
    listeners.abort();
  };
}

document.addEventListener("astro:page-load", () => {
  const map = document.querySelector<HTMLElement>("[data-screens]");
  const deck = document.querySelector<HTMLElement>("[data-screen-deck]");
  const feed = document.getElementById("activity");
  if (!map || !deck || !feed) return;
  const release = setupScreens(map, deck, feed);
  document.addEventListener("astro:before-swap", release, { once: true });

  document.querySelector<HTMLButtonElement>(".feed-back-top")?.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: reducedMotion() ? "instant" : "smooth" });
    document.querySelector<HTMLAnchorElement>(".home-activity-link")?.focus({ preventScroll: true });
  });
});
