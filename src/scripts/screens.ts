import { followVerticalStops, type Stop } from "./vertical-stops";
import { wheelGesture } from "./wheel-gesture";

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
  "/posts": "posts - kualta",
  "/music": "music - kualta",
};

const MUSIC_PATH = /^\/music(?:\/|$)/;
const LINKS_PATH = /^\/(?:links|contacts|socials)$/;
const EDITABLE = 'input, textarea, select, [contenteditable], dialog[open], [role="dialog"], [popover]:popover-open';

/** A nudge this far sideways on a trackpad is enough, as it is down to the feed. */
const SWIPE_PX = 24;

const HOME_KEYS: Record<string, Screen> = { ArrowLeft: "projects", ArrowRight: "music", ArrowUp: "links" };
const WAY_BACK: Partial<Record<Screen, string>> = { projects: "ArrowRight", links: "ArrowDown" };

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function screenAt(path: string): Screen | undefined {
  if (MUSIC_PATH.test(path)) return "music";
  if (LINKS_PATH.test(path)) return "links";
  return undefined;
}

/** Something inside the map, such as a wide score, that takes the sideways scroll for itself. */
function scrollsSideways(target: EventTarget | null, map: HTMLElement): boolean {
  for (
    let element = target instanceof Element ? target : null;
    element && element !== map;
    element = element.parentElement
  )
    if (element.scrollWidth > element.clientWidth && /auto|scroll/.test(getComputedStyle(element).overflowX))
      return true;
  return false;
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
    const filter = feed.querySelector<HTMLElement>("[data-activity-list]")?.dataset.activityFilter;
    return filter === "articles" ? "/posts" : "/feed";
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
  document.addEventListener("feed:filter", syncAddress, { signal });

  function followLink(event: MouseEvent): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
    if (!link || link.target || link.origin !== location.origin) return;
    const screen = link.dataset.screenLink ?? screenAt(link.pathname);
    if (!screen) return;
    event.preventDefault();
    requested = screen === "music" ? link.pathname : undefined;
    // a click made from the keyboard carries its focus along
    focusOnArrival = event.detail === 0;
    // the mini player floats over the feed too, so the map may be a page above
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" });
    show(screen as Screen);
  }
  map.addEventListener("click", followLink, { signal });
  // the bell leads to the links, and floats outside the map
  document.querySelector<HTMLElement>(".newsletter-toggle")?.addEventListener("click", followLink, { signal });

  let swiped = 0;
  let held = false;
  const gesture = wheelGesture();
  map.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey || !event.cancelable || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      if (scrollsSideways(event.target, map)) return;
      event.preventDefault();
      const delta = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerWidth : 1);
      const turned = Math.sign(delta) !== Math.sign(swiped);
      const rested = gesture.rested(event.timeStamp);
      if (rested || (held && (turned || gesture.renewed(Math.abs(delta), event.timeStamp)))) {
        swiped = 0;
        held = false;
      }
      if (held) return;
      swiped = turned ? delta : swiped + delta;
      if (Math.abs(swiped) < SWIPE_PX) return;
      held = true;
      gesture.begin(Math.abs(delta), event.timeStamp);
      if (current === "links") return;
      show(COLUMNS[COLUMNS.indexOf(current) + Math.sign(swiped)] ?? current);
    },
    { passive: false, signal },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest(EDITABLE)) return;
      if (document.querySelector("dialog[open]") || window.scrollY > innerHeight / 2) return;
      let next: Screen | undefined;
      if (current === "home") next = HOME_KEYS[event.key];
      // on the music screen the arrows already seek
      else if (event.key === "Escape" || event.key === WAY_BACK[current]) next = "home";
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
