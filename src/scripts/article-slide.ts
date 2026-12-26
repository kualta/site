import { navigate } from "astro:transitions/client";
import { isForPage, wayOf } from "./keys";
import "./map-slide";
import { followDrag } from "./sideways-drag";
import { onSwipe, scrollsSideways } from "./sideways-swipe";
import { EDITABLE } from "./vertical-stops";
import { keepPage, letGo } from "./warm-pages";

/**
 * An article is the screen to the right of the feed, and the stories the one to its left: a swipe, a drag, an arrow or
 * the back button leads back to the feed as it was left. The slides are the map's own (map-slide.ts); here is what
 * makes the feed the same one.
 */
const BESIDE_FEED = /^\/(?:posts\/(?!tags\/)[^/]+|stories(?:\/[^/]+)?)\/?$/;
const LIST_PATH = /^\/(?:feed|posts)?$/;
const LIST_URL = "/posts";

/** The feed that an article or the stories were opened from. */
interface List {
  href: string;
  /** its place in the tab's history */
  index: number;
  feed: Element | null;
}

let list: List | undefined;
/** the history entry on screen: by the time the router announces a traversal, `history.state` is the next one's */
let shownIndex = historyIndex();

const root = document.documentElement;

function historyIndex(): number {
  return history.state?.index ?? 0;
}

function isPlainClick({ button, metaKey, ctrlKey, shiftKey, altKey }: MouseEvent): boolean {
  return button === 0 && !metaKey && !ctrlKey && !shiftKey && !altKey;
}

function goBack(): void {
  if (list && list.index < historyIndex()) history.go(list.index - historyIndex());
  else void navigate(LIST_URL);
}

function forgetList(): void {
  if (list) letGo(list.href);
  list = undefined;
}

document.addEventListener("astro:before-preparation", ({ from, to, navigationType }) => {
  if (BESIDE_FEED.test(to.pathname)) {
    // from one of them to another, the feed is still where back leads
    if (!document.querySelector("[data-screens]")) return;
    list = {
      // a traversal has already moved the address on
      href: navigationType === "traverse" ? LIST_URL : location.href,
      index: shownIndex,
      feed: document.querySelector("[data-activity-widget]"),
    };
    return;
  }
  if (!BESIDE_FEED.test(from.pathname) || !LIST_PATH.test(to.pathname)) forgetList();
});

document.addEventListener("astro:before-swap", (event) => {
  if (!BESIDE_FEED.test(event.from.pathname) || !LIST_PATH.test(event.to.pathname)) return;
  // the feed itself comes back, with the rows that had been scrolled to, or there would be nothing at that depth to return to
  const feed = list && shownIndex > historyIndex() ? list.feed : undefined;
  forgetList();
  if (!feed) return;
  const opened = event.from.pathname;
  const swap = event.swap;
  event.swap = () => {
    swap();
    document.querySelector("[data-activity-widget]")?.replaceWith(feed);
  };
  document.addEventListener(
    "astro:after-swap",
    () => document.querySelector<HTMLElement>(`[data-active] a[href="${opened}"]`)?.focus({ preventScroll: true }),
    { once: true },
  );
});

/** The stories go back to the feed they were opened from, however they are left for it. */
function followStories(): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const returns = (path: string) =>
    path === "/feed" && list !== undefined && new URL(list.href, location.href).pathname === path;
  document.addEventListener(
    "map:travel",
    (event) => {
      if (!returns((event as CustomEvent<string>).detail)) return;
      event.preventDefault();
      goBack();
    },
    { signal },
  );
  document.addEventListener(
    "click",
    (event) => {
      if (!isPlainClick(event)) return;
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target || link.origin !== location.origin || !returns(link.pathname)) return;
      event.preventDefault();
      goBack();
    },
    { capture: true, signal },
  );
  return () => listeners.abort();
}

function followArticle(page: HTMLElement): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  let leaving = false;

  function leave(): void {
    if (leaving) return;
    leaving = true;
    goBack();
  }

  document.addEventListener(
    "click",
    (event) => {
      if (!isPlainClick(event)) return;
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target || link.origin !== location.origin || link.pathname !== LIST_URL) return;
      event.preventDefault();
      leave();
    },
    { capture: true, signal },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if ((wayOf(event) !== "left" && event.key !== "Escape") || !isForPage(event)) return;
      event.preventDefault();
      leave();
    },
    { signal },
  );

  onSwipe({ area: document.body, leads: (direction) => direction < 0, step: leave, signal });

  followDrag({
    direction: 1,
    moving: [page],
    starts: (target) => !target.closest(EDITABLE) && !scrollsSideways(target, document.body),
    go: leave,
    signal,
  });

  return () => listeners.abort();
}

document.addEventListener("astro:page-load", () => {
  shownIndex = historyIndex();
  if (!BESIDE_FEED.test(location.pathname)) return;
  if (list) keepPage(list.href);
  const article = document.querySelector<HTMLElement>("[data-article-page]");
  document.addEventListener("astro:before-swap", article ? followArticle(article) : followStories(), { once: true });
});
