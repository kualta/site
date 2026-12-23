import { columnAt, columnPath, readFeedColumn } from "@/lib/activity/articles";
import type { Way } from "@/lib/site-map";
import { isForPage, wayOf } from "./keys";
import { scrollsSideways, sidewaysSwipe } from "./sideways-swipe";
import { followVerticalStops, type Stop } from "./vertical-stops";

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

/** The screens a trip on the drawn map can end at; a record is left to the router, which the shelf takes it from. */
const MAP_SCREENS: Record<string, Screen> = { "/": "home", "/links": "links", "/projects": "projects", "/music": "music" };

const FROM_HOME: Partial<Record<Way, Screen>> = { left: "projects", right: "music", up: "links" };
const WAY_BACK: Partial<Record<Screen, Way>> = { projects: "right", links: "down" };

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function screenAt(path: string): Screen | undefined {
  if (MUSIC_PATH.test(path)) return "music";
  if (LINKS_PATH.test(path)) return "links";
  return undefined;
}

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
    // the router keeps its own state on the entry, so replace the URL and nothing else
    history.replaceState(history.state, "", path + location.search);
    document.title = TITLES[path] ?? "kualta";
  }

  /** Only the screen in view takes focus, and the page scrolls down to the feed from the name alone. */
  function settle(): void {
    document.documentElement.dataset.screen = current;
    for (const panel of panels) {
      // the player hides its own controls, since its mini version lives in the same panel
      if (nameOf(panel) !== "music") panel.inert = nameOf(panel) !== current;
      for (const link of panel.querySelectorAll<HTMLElement>(".screen-return")) link.inert = nameOf(panel) !== current;
    }
  }

  function follow(): void {
    const next = inView();
    if (next === current) return;
    current = next;
    settle();
    syncAddress();
    requested = undefined;
    document.dispatchEvent(new CustomEvent("screens:change"));
    if (focusOnArrival) panels.find((panel) => nameOf(panel) === current)?.focus({ preventScroll: true });
    focusOnArrival = false;
  }

  function show(screen: Screen): void {
    const behavior = reducedMotion() ? "instant" : "smooth";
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

  function go(stop: Stop): void {
    window.scrollTo({ top: stop === "feed" ? feedTop() : 0, behavior: reducedMotion() ? "instant" : "smooth" });
    show(stop === "feed" ? "home" : stop);
  }

  settle();
  map.addEventListener("scroll", follow, { passive: true, signal });
  deck.addEventListener("scroll", follow, { passive: true, signal });
  window.addEventListener("scroll", syncAddress, { passive: true, signal });
  document.addEventListener("feed:column", syncAddress, { signal });

  function followLink(event: MouseEvent): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
    if (!link || link.target || link.origin !== location.origin) return;
    const screen = link.dataset.screenLink ?? screenAt(link.pathname);
    if (!screen) return;
    event.preventDefault();
    // a click made from the keyboard carries its focus along
    open(screen as Screen, link.pathname, event.detail === 0);
  }

  function open(screen: Screen, path: string, withFocus: boolean): void {
    requested = screen === "music" ? path : undefined;
    focusOnArrival = withFocus;
    // the mini player floats over the feed too, so the map may be a page above
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" });
    show(screen);
  }

  function scrollProjects(way: Way, held: boolean): void {
    const projects = panels.find((panel) => nameOf(panel) === "projects")?.querySelector(".screen-scroll");
    const top = (way === "up" ? -1 : 1) * (held ? 48 : innerHeight * 0.3);
    projects?.scrollBy({ top, behavior: held || reducedMotion() ? "instant" : "smooth" });
  }

  /** A room picked on the drawn map; what isn't on this page is left to the router. */
  function travel(event: Event): void {
    const { path } = (event as CustomEvent<{ path: string }>).detail;
    const screen = MAP_SCREENS[path];
    if (screen) {
      event.preventDefault();
      if (screen !== current || window.scrollY > 0) open(screen, path, true);
    } else if (current === "home" && columnAt(path)) {
      event.preventDefault();
      go("feed");
      document.dispatchEvent(new CustomEvent("feed:show", { detail: columnAt(path) }));
    }
  }
  document.addEventListener("map:travel", travel, { signal });
  map.addEventListener("click", followLink, { signal });
  // the bell leads to the links, and floats outside the map
  document.querySelector<HTMLElement>(".newsletter-toggle")?.addEventListener("click", followLink, { signal });

  const swipe = sidewaysSwipe();
  map.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey) return;
      const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY) && !scrollsSideways(event.target, map);
      if (sideways && event.cancelable) event.preventDefault();
      const pixels = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerWidth : 1);
      const step = swipe.step(sideways ? pixels : 0, event.timeStamp);
      if (step && current !== "links") show(COLUMNS[COLUMNS.indexOf(current) + step] ?? current);
    },
    { passive: false, signal },
  );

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
      if (current === "home" && way === "down") {
        event.preventDefault();
        go("feed");
        return;
      }
      if (current === "projects" && (way === "up" || way === "down")) {
        event.preventDefault();
        scrollProjects(way, event.repeat);
        return;
      }
      let next: Screen | undefined;
      if (current === "home") next = way && FROM_HOME[way];
      // on the music screen the arrows already seek, and of the letters only h is free
      else if (current === "music") next = event.key === "Escape" || event.key === "h" ? "home" : undefined;
      else if (event.key === "Escape" || way === WAY_BACK[current]) next = "home";
      if (!next) return;
      event.preventDefault();
      focusOnArrival = true;
      show(next);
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
