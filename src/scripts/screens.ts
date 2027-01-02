import { columnAt, columnPath, type FeedColumn, readFeedColumn } from "@/lib/activity/articles";
import { onward, roomAround, roomAt, routeBetween, type Way } from "@/lib/site-map";
import { glide } from "./glide";
import { isForPage, wayOf } from "./keys";
import { type Arrival, moveAddress, openHome, travel } from "./map-slide";
import { onSwipe } from "./sideways-swipe";
import { followVerticalStops } from "./vertical-stops";
import { warmAround } from "./warm-pages";

/**
 * The home page is a small map: projects to the left of the name, music to the
 * right, the links above, the feed below. The address bar names the screen being read, and each
 * of those addresses is a real page that opens the same map at that screen.
 */
type Screen = "projects" | "home" | "links" | "music";
/** What is above one another in the middle, with the page that opens off the top of it. */
type Stop = "above" | "links" | "home" | "feed";
/** On the music screen, the line Ku is playing and the whole sheet above it. */
type Score = "line" | "sheet";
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

/** Which screen each room of the map is; the rest of the page's rooms are columns of the feed. */
const SCREENS: Record<string, Screen> = { projects: "projects", kualta: "home", contacts: "links", music: "music" };

/** the end of a glide is slow, so the next leg of a trip sets off this near to it */
const NEARLY = 0.02;
/** the longest a leg is waited for, should something stop it on the way */
const LEG_MS = 1200;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function setupScreens(map: HTMLElement, deck: HTMLElement, links: HTMLElement, feed: HTMLElement): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const across = glide(map, "left", signal);
  const alongDeck = glide(deck, "top", signal);
  const alongPage = glide(document.documentElement, "top", signal);
  const panels = [...map.querySelectorAll<HTMLElement>("[data-screen-panel]")];
  const nameOf = (panel: HTMLElement) => panel.dataset.screenPanel as Screen;
  const feedTop = () => Math.round(feed.getBoundingClientRect().top + window.scrollY);
  const inFeed = () => feed.getBoundingClientRect().top <= innerHeight / 2;
  const leftOf = (screen: Screen) => COLUMNS.indexOf(screen === "links" ? "home" : screen) * map.clientWidth;
  const topOf = (screen: Screen) => (screen === "links" ? -deck.clientHeight : 0);

  function inView(): Screen {
    // A late scroll from the row above must never lock the page or make the visible feed inert.
    if (inFeed()) {
      if (map.scrollLeft !== map.clientWidth) across.align(map.clientWidth);
      if (deck.scrollTop !== 0) alongDeck.align(0);
      return "home";
    }
    const column = COLUMNS[Math.round(map.scrollLeft / Math.max(1, map.clientWidth))] ?? "home";
    // the deck runs from the bottom up, so the links are at negative offsets
    return column === "home" && deck.scrollTop < -deck.clientHeight / 2 ? "links" : column;
  }

  let current = inView();
  let width = map.clientWidth;
  let height = map.clientHeight;
  let atHeader = Math.abs(feed.getBoundingClientRect().top) <= 1;
  let feedTouch = false;
  /** the exact address a followed link asked for, such as one record's */
  let requested: string | undefined;
  let focusOnArrival = false;
  /** counts the walks, so that a new one ends the last */
  let walks = 0;
  /** passing through on the way to somewhere else, which the address already names or is about to */
  let quiet = false;

  function address(): string {
    if (current === "projects") return "/projects";
    if (current === "music") return requested ?? (MUSIC_PATH.test(location.pathname) ? location.pathname : "/music");
    if (current === "links") return LINKS_PATH.test(location.pathname) ? location.pathname : "/links";
    if (!inFeed()) return "/";
    return columnPath(readFeedColumn(feed.querySelector<HTMLElement>("[data-feed-column]")?.dataset.feedColumn));
  }

  function syncAddress(): void {
    if (quiet || document.documentElement.hasAttribute("data-story-open")) return;
    const path = address();
    if (location.pathname === path) return;
    moveAddress(path);
    document.title = TITLES[path] ?? "kualta";
  }

  /** Only the screen in view takes focus, and the page scrolls down to the feed from the name alone. */
  function settle(): void {
    document.documentElement.dataset.screen = current;
    feed.inert = current !== "home";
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

  // WebKit can report the clamped scroll offsets before resize. Keep the page that was in view,
  // and follow the feed's top edge only if the reader hadn't scrolled past it.
  function resize(): void {
    const home = window.scrollY <= 1;
    if (home || width !== map.clientWidth) map.style.height = "";
    if (width === map.clientWidth && height === map.clientHeight) return;
    width = map.clientWidth;
    height = map.clientHeight;
    across.align(leftOf(current));
    alongDeck.align(topOf(current));
    if (atHeader && !home) alongPage.align(feedTop());
  }

  function follow(): void {
    resize();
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

  function show(screen: Screen): void {
    across.moveTo(() => leftOf(screen));
    if (screen === "links" && deck.scrollTop === 0) links.scrollTop = 0;
    if (screen === "home" || screen === "links") alongDeck.moveTo(() => topOf(screen));
  }

  function crossing(direction: number): { from: Stop | Score; to: Stop | Score; fresh?: boolean } | undefined {
    if (current === "music") {
      const score = map.querySelector("[data-score-scroll]");
      if (!score) return undefined;
      if (!document.documentElement.hasAttribute("data-sheet"))
        return direction < 0 ? { from: "line", to: "sheet" } : undefined;
      // reading to the last line and leaving it are separate gestures, as with the contacts
      const atEnd = score.scrollTop + score.clientHeight >= score.scrollHeight - 1;
      return direction > 0 && atEnd ? { from: "sheet", to: "line", fresh: true } : undefined;
    }
    if (current === "links") {
      if (direction < 0) {
        const atTop = links.scrollTop <= 1;
        return atTop && onward("/links", "up") ? { from: "links", to: "above", fresh: true } : undefined;
      }
      // Scrolling to the bottom of the contacts and leaving them are separate gestures.
      const atEnd = links.scrollTop + links.clientHeight >= links.scrollHeight - 1;
      return atEnd ? { from: "links", to: "home", fresh: true } : undefined;
    }
    if (current !== "home") return undefined;
    if (direction > 0) return window.scrollY < feedTop() - 1 ? { from: "home", to: "feed" } : undefined;
    if (window.scrollY <= 1) return onward("/", "up") ? { from: "home", to: "links" } : undefined;
    return window.scrollY <= feedTop() + 1 ? { from: "feed", to: "home" } : undefined;
  }

  function go(stop: Stop | Score | Screen): void {
    endReading();
    if (stop === "line" || stop === "sheet") {
      document.dispatchEvent(new CustomEvent("score:show", { detail: stop }));
      return;
    }
    if (stop === "above") {
      step("up");
      return;
    }
    alongPage.moveTo(stop === "feed" ? feedTop : () => 0);
    show(stop === "feed" ? "home" : stop);
  }

  settle();
  window.addEventListener(
    "touchstart",
    (event) => {
      // A second touch can finish a glide before the browser sends its last scroll event.
      follow();
      feedTouch = event.touches.length === 1 && window.scrollY >= feedTop() - 1;
      // A collapsing phone toolbar grows 100dvh. Keep Home's height until we return to
      // it or rotate, or the feed will move under a scroll or even between a tap and click.
      if (feedTouch) map.style.height = `${height}px`;
    },
    { passive: true, signal },
  );
  function endReading(): void {
    feedTouch = false;
    map.removeAttribute("data-reading-feed");
  }
  document.addEventListener("astro:before-preparation", endReading, { signal });
  window.addEventListener("keydown", endReading, { signal });
  window.addEventListener("mousedown", endReading, { signal });
  window.addEventListener("wheel", endReading, { passive: true, signal });
  window.addEventListener("resize", resize, { signal });
  map.addEventListener("scroll", follow, { passive: true, signal });
  deck.addEventListener("scroll", follow, { passive: true, signal });
  window.addEventListener(
    "scroll",
    () => {
      follow();
      // A scroll that started inside the list must not drag the name partway into view.
      // Only a fresh swipe at the header can start the slide home.
      if (feedTouch && window.scrollY < feedTop() - 1) {
        // Momentum can outlast touchend and scrollend. Keep the header as the only snap target
        // once the finger reaches it, without changing the snap points on taps or sideways swipes.
        map.toggleAttribute("data-reading-feed", true);
        window.scrollTo({ top: feedTop(), behavior: "instant" });
      }
      atHeader = Math.abs(feed.getBoundingClientRect().top) <= 1;
      resetFeed();
      syncAddress();
    },
    { passive: true, signal },
  );
  document.addEventListener("feed:column", syncAddress, { signal });

  function showColumn(column: FeedColumn, instant: boolean): void {
    document.dispatchEvent(new CustomEvent("feed:show", { detail: { column, instant } }));
  }

  /** Scrolls to a room next to this one. */
  function moveTo(path: string, withFocus: boolean): void {
    const room = roomAt(path);
    if (!room) return;
    const column = columnAt(path);
    requested = room.name === "music" ? path : undefined;
    focusOnArrival = withFocus && !column && SCREENS[room.name] !== current;
    if (!column) go(SCREENS[room.name]);
    else if (window.scrollY < feedTop() - 1) go("feed");
    else showColumn(column, false);
  }

  /** Whether a room is where the page now rests, or so nearly that the next leg can set off. */
  function isAt(path: string): boolean {
    const column = columnAt(path);
    if (column) {
      const pane = feed.querySelector<HTMLElement>("[data-feed-pane][data-active]");
      return window.scrollY >= feedTop() - 1 && readFeedColumn(pane?.dataset.feedPane) === column;
    }
    const screen = SCREENS[roomAt(path)?.name ?? ""];
    return (
      Math.abs(map.scrollLeft - leftOf(screen)) < map.clientWidth * NEARLY &&
      (screen === "projects" ||
        screen === "music" ||
        Math.abs(deck.scrollTop - topOf(screen)) < innerHeight * NEARLY) &&
      window.scrollY < innerHeight * NEARLY
    );
  }

  async function reach(path: string): Promise<void> {
    const until = performance.now() + LEG_MS;
    while (!isAt(path) && performance.now() < until && !signal.aborted) await new Promise(requestAnimationFrame);
  }

  /** Passes through rooms that each touch the next; says whether it got to the last. */
  async function walk(
    stops: string[],
    { withFocus = false, leaving }: { withFocus?: boolean; leaving?: AbortSignal } = {},
  ): Promise<boolean> {
    walks += 1;
    const own = walks;
    if (leaving) {
      quiet = true;
      // the page is staying after all
      leaving.addEventListener("abort", () => endQuiet(), { signal });
    }
    resetFeed();
    for (const [index, path] of stops.entries()) {
      moveTo(path, withFocus && index === stops.length - 1);
      await reach(path);
      // somewhere else was asked for on the way
      if (own !== walks || signal.aborted) return false;
    }
    return true;
  }

  function endQuiet(): void {
    quiet = false;
    syncAddress();
  }

  async function finishTrip({ stops, top, entered }: Arrival): Promise<void> {
    quiet = stops.length > 0;
    await entered;
    if (signal.aborted) return;
    const finished = await walk(stops);
    if (signal.aborted) return;
    endQuiet();
    if (!finished) return;
    if (stops.length && top > feedTop() + 1) window.scrollTo({ top, behavior: "smooth" });
    document.dispatchEvent(new CustomEvent("map:arrived"));
  }

  function followLink(event: MouseEvent): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
    if (!link || link.target || link.origin !== location.origin) return;
    link.closest<HTMLElement>("#touch-map")?.hidePopover();
    if (link.classList.contains("home-activity-link")) {
      event.preventDefault();
      go("feed");
      return;
    }
    if (link.hash) return;
    if (!roomAt(link.pathname)?.home || roomAround(link.pathname)) return;
    event.preventDefault();
    if (link.pathname === "/" && inFeed()) {
      go("home");
      return;
    }
    // a click made from the keyboard carries its focus along
    void walk(routeBetween(address(), link.pathname), { withFocus: event.detail === 0 });
  }

  function scrollProjects(way: Way, held: boolean): void {
    const projects = panels.find((panel) => nameOf(panel) === "projects")?.querySelector(".screen-scroll");
    const top = (way === "up" ? -1 : 1) * (held ? 48 : innerHeight * 0.3);
    projects?.scrollBy({ top, behavior: held || reducedMotion() ? "instant" : "smooth" });
  }

  function step(way: Way, withFocus = false): void {
    const next = onward(address(), way);
    if (next) void travel(next.path, withFocus);
  }

  map.addEventListener("click", followLink, { signal });
  const controls = document.querySelector<HTMLElement>(".site-controls");
  if (controls) {
    controls.addEventListener("click", followLink, { signal });
    // The fixed controls sit outside both the map and the feed's native scroll areas.
    onSwipe({
      area: controls,
      drag: () => [],
      step(direction) {
        const way = direction < 0 ? "left" : "right";
        controls.querySelector<HTMLAnchorElement>(`[data-mobile-way="${way}"][href]`)?.click();
      },
      signal,
    });
  }
  document.querySelector<HTMLButtonElement>(".feed-back-top")?.addEventListener(
    "click",
    () => {
      go("home");
      map.querySelector<HTMLAnchorElement>(".home-activity-link")?.focus({ preventScroll: true });
    },
    { signal },
  );
  // the bell leads to the links, and floats outside the map
  document.querySelector<HTMLElement>(".newsletter-toggle")?.addEventListener("click", followLink, { signal });

  onSwipe({
    area: map,
    drag(direction) {
      // The touch target was picked before its touchstart finished the slide down.
      if (inFeed()) return [];
      const next = onward(address(), direction < 0 ? "left" : "right");
      return next && !next.home ? panels.filter((panel) => nameOf(panel) === current) : undefined;
    },
    step: (direction) => step(direction < 0 ? "left" : "right"),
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
      if (!event.repeat) void travel(leaves || !next ? "/" : next.path, true);
    },
    { signal },
  );

  // The browser scrolls a screen that has focus by itself, which would reach even those that are put away.
  map.addEventListener(
    "keydown",
    (event) => {
      if (current !== "home") return;
      const scrollsUp = ["ArrowUp", "PageUp", "Home"].includes(event.key) || (event.key === " " && event.shiftKey);
      const way = scrollsUp ? "up" : event.key === "ArrowLeft" && "left";
      if (way && !onward("/", way)) event.preventDefault();
    },
    { signal },
  );

  const release = followVerticalStops({ crossing, go });
  const coming = openHome({ walk }, signal);
  if (coming) void finishTrip(coming);
  return () => {
    release();
    listeners.abort();
  };
}

document.addEventListener("astro:page-load", () => {
  const map = document.querySelector<HTMLElement>("[data-screens]");
  const deck = document.querySelector<HTMLElement>("[data-screen-deck]");
  const links = document.querySelector<HTMLElement>("[data-contacts-scroll]");
  const feed = document.getElementById("activity");
  if (!map || !deck || !links || !feed) return;
  const release = setupScreens(map, deck, links, feed);
  document.addEventListener("astro:before-swap", release, { once: true });
});
