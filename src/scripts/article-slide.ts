import { navigate } from "astro:transitions/client";
import { isForPage, wayOf } from "./keys";
import "./map-slide";
import { followDrag } from "./sideways-drag";
import { onSwipe, scrollsSideways } from "./sideways-swipe";
import { EDITABLE } from "./vertical-stops";
import { keepPage, letGo } from "./warm-pages";

/**
 * An article is the screen to the right of the feed: a swipe, a drag, the left arrow or the back button leads back to
 * the feed as it was left. The slides are the map's own (map-slide.ts); here is what makes the feed the same one.
 */
const ARTICLE_PATH = /^\/posts\/(?!tags\/)[^/]+\/?$/;
const LIST_PATH = /^\/(?:feed|posts|code)?$/;
const LIST_URL = "/posts";

/** The feed an article was opened from. */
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

function goBack(): void {
  if (list && list.index < historyIndex()) history.go(list.index - historyIndex());
  else void navigate(LIST_URL);
}

function forgetList(): void {
  if (list) letGo(list.href);
  list = undefined;
}

document.addEventListener("astro:before-preparation", ({ from, to, navigationType }) => {
  if (ARTICLE_PATH.test(to.pathname)) {
    // from one article to another, the feed is still where back leads
    if (!document.querySelector("[data-screens]")) return;
    list = {
      // a traversal has already moved the address on to the article
      href: navigationType === "traverse" ? LIST_URL : location.href,
      index: shownIndex,
      feed: document.querySelector("[data-activity-widget]"),
    };
    return;
  }
  if (!ARTICLE_PATH.test(from.pathname) || !LIST_PATH.test(to.pathname)) forgetList();
});

document.addEventListener("astro:before-swap", (event) => {
  if (!ARTICLE_PATH.test(event.from.pathname) || !LIST_PATH.test(event.to.pathname)) return;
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

function followArticle(page: HTMLElement): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const moving = [page, document.querySelector<HTMLElement>(".site-header a")].filter((element) => element !== null);
  let leaving = false;

  function leave(): void {
    if (leaving) return;
    leaving = true;
    goBack();
  }

  document.addEventListener(
    "click",
    (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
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
    moving,
    starts: (target) => !target.closest(EDITABLE) && !scrollsSideways(target, document.body),
    go: leave,
    signal,
  });

  return () => listeners.abort();
}

document.addEventListener("astro:page-load", () => {
  shownIndex = historyIndex();
  const page = document.querySelector<HTMLElement>("[data-article-page]");
  if (!page) return;
  if (list) keepPage(list.href);
  document.addEventListener("astro:before-swap", followArticle(page), { once: true });
});
