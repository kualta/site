import { transitionFirstScreen } from "./first-screen-scroll";

/**
 * The home page is a small map: projects to the left of the name, music to the
 * right, the feed below. The address bar names the screen being read, and each
 * of those addresses is a real page that opens the same map at that screen.
 */
type Screen = "projects" | "home" | "music";

/** The player names the tab after its record once the music screen is open. */
const TITLES: Record<string, string> = {
  "/projects": "projects - kualta",
  "/posts": "posts - kualta",
  "/music": "music - kualta",
};

const MUSIC_PATH = /^\/music(?:\/|$)/;
const EDITABLE = 'input, textarea, select, [contenteditable], dialog[open], [role="dialog"], [popover]:popover-open';

/** A nudge this far sideways on a trackpad is enough, as it is down to the feed. */
const SWIPE_PX = 24;
/** A gesture and its momentum are over once the wheel has been still this long. */
const QUIET_MS = 150;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Something inside the map, such as a wide score, that takes the sideways scroll for itself. */
function scrollsSideways(target: EventTarget | null, map: HTMLElement): boolean {
  for (let element = target instanceof Element ? target : null; element && element !== map; element = element.parentElement)
    if (element.scrollWidth > element.clientWidth && /auto|scroll/.test(getComputedStyle(element).overflowX)) return true;
  return false;
}

function setupScreens(map: HTMLElement, feed: HTMLElement): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const panels = [...map.querySelectorAll<HTMLElement>("[data-screen-panel]")];
  const nameOf = (panel: HTMLElement) => panel.dataset.screenPanel as Screen;
  const inView = (): Screen => nameOf(panels[Math.round(map.scrollLeft / Math.max(1, map.clientWidth))] ?? panels[1]);

  let current = inView();
  /** the exact address a followed link asked for, such as one record's */
  let requested: string | undefined;
  let focusOnArrival = false;

  function address(): string {
    if (current === "projects") return "/projects";
    if (current === "music") return requested ?? (MUSIC_PATH.test(location.pathname) ? location.pathname : "/music");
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

  /** Only the screen in view takes focus, and the page scrolls down to the feed from the middle one alone. */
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
    const index = panels.findIndex((panel) => nameOf(panel) === screen);
    map.scrollTo({ left: index * map.clientWidth, behavior: reducedMotion() ? "instant" : "smooth" });
  }

  settle();
  map.addEventListener("scroll", follow, { passive: true, signal });
  window.addEventListener("scroll", syncAddress, { passive: true, signal });
  document.addEventListener("feed:filter", syncAddress, { signal });

  map.addEventListener(
    "click",
    (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target || link.origin !== location.origin) return;
      const screen = link.dataset.screenLink ?? (MUSIC_PATH.test(link.pathname) ? "music" : undefined);
      if (!screen) return;
      event.preventDefault();
      requested = screen === "music" ? link.pathname : undefined;
      // a click made from the keyboard carries its focus along
      focusOnArrival = event.detail === 0;
      // the mini player floats over the feed too, so the map may be a page above
      if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" });
      show(screen as Screen);
    },
    { signal },
  );

  let swiped = 0;
  let swipedAt = 0;
  let lastDelta = 0;
  let quiet = 0;
  map.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey || !event.cancelable || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      if (scrollsSideways(event.target, map)) return;
      event.preventDefault();
      const delta = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerWidth : 1);
      window.clearTimeout(quiet);
      quiet = window.setTimeout(() => {
        swiped = swipedAt = lastDelta = 0;
      }, QUIET_MS);
      // momentum only fades, so a wheel that picks up again is another swipe
      const again = event.timeStamp - swipedAt > 300 && Math.abs(delta) > Math.abs(lastDelta) * 1.5 + 8;
      const turned = Math.sign(delta) !== Math.sign(swiped);
      if (swipedAt && (again || turned)) swiped = swipedAt = 0;
      lastDelta = delta;
      if (swipedAt) return;
      swiped = turned ? delta : swiped + delta;
      if (Math.abs(swiped) < SWIPE_PX) return;
      swipedAt = event.timeStamp;
      const next = panels[panels.findIndex((panel) => nameOf(panel) === current) + Math.sign(swiped)];
      show(next ? nameOf(next) : current);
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
      if (current === "home") next = ({ ArrowLeft: "projects", ArrowRight: "music" } as const)[event.key as "ArrowLeft"];
      // on the music screen the arrows already seek
      else if (event.key === "Escape" || (current === "projects" && event.key === "ArrowRight")) next = "home";
      if (!next) return;
      event.preventDefault();
      focusOnArrival = true;
      show(next);
    },
    { signal },
  );

  const release = transitionFirstScreen(feed, () => current === "home");
  return () => {
    release();
    listeners.abort();
  };
}

document.addEventListener("astro:page-load", () => {
  const map = document.querySelector<HTMLElement>("[data-screens]");
  const feed = document.getElementById("activity");
  if (!map || !feed) return;
  const release = setupScreens(map, feed);
  document.addEventListener("astro:before-swap", release, { once: true });

  document.querySelector<HTMLButtonElement>(".feed-back-top")?.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: reducedMotion() ? "instant" : "smooth" });
    document.querySelector<HTMLAnchorElement>(".home-activity-link")?.focus({ preventScroll: true });
  });
});
