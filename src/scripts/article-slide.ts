import { navigate } from "astro:transitions/client";
import { wayBetween } from "@/lib/site-map";
import { isForPage, wayOf } from "./keys";
import { followDrag } from "./sideways-drag";
import { scrollsSideways, sidewaysSwipe } from "./sideways-swipe";
import { EDITABLE } from "./vertical-stops";

/**
 * An article is the screen to the right of the feed: opening one slides the page over to it, and a swipe, a drag, the
 * left arrow or the back button slides back to the feed as it was left. Any other two pages slide the way they lie on
 * the site's map. The slide itself is a view transition, drawn in globals.css for the way `data-slide` says.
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
  /** its HTML, asked for while the article is read so that going back doesn't wait */
  html?: Promise<string | undefined>;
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

async function fetchPage(href: string): Promise<string | undefined> {
  try {
    const response = await fetch(href, { headers: { accept: "text/html" } });
    return response.ok ? await response.text() : undefined;
  } catch {
    return undefined;
  }
}

/** Styles the page on screen doesn't have, loaded before the swap so that the next one never shows without them. */
async function loadStyles(page: Document): Promise<void> {
  const missing = [...page.querySelectorAll<HTMLLinkElement>('head link[rel="stylesheet"]')]
    .map((link) => link.getAttribute("href"))
    .filter((href) => href && !document.querySelector(`link[rel="stylesheet"][href="${CSS.escape(href)}"]`));
  await Promise.all(
    missing.map(
      (href) =>
        new Promise((done) => {
          const preload = Object.assign(document.createElement("link"), { rel: "preload", as: "style", href });
          preload.onload = preload.onerror = done;
          document.head.append(preload);
        }),
    ),
  );
}

document.addEventListener("astro:before-preparation", (event) => {
  const { from, to, navigationType } = event;
  const way = wayBetween(from.pathname, to.pathname);
  if (way) root.dataset.slide = way;
  else delete root.dataset.slide;

  const toArticle = ARTICLE_PATH.test(to.pathname);
  if (toArticle && document.querySelector("[data-screens]")) {
    list = {
      // a traversal has already moved the address on to the article
      href: navigationType === "traverse" ? LIST_URL : location.href,
      index: shownIndex,
      feed: document.querySelector("[data-activity-widget]"),
    };
    return;
  }
  // from one article to another, the feed is still where back leads
  if (toArticle) return;
  if (!ARTICLE_PATH.test(from.pathname) || !LIST_PATH.test(to.pathname)) {
    list = undefined;
    return;
  }

  const warm = navigationType === "traverse" && list?.href === to.href ? list.html : undefined;
  const load = event.loader;
  event.loader = async () => {
    const html = await warm;
    if (!html) return load();
    const page = new DOMParser().parseFromString(html, "text/html");
    for (const element of page.querySelectorAll("noscript")) element.remove();
    await loadStyles(page);
    event.newDocument = page;
  };
});

document.addEventListener("astro:before-swap", (event) => {
  const slide = root.dataset.slide;
  if (!slide) return;
  const closing = ARTICLE_PATH.test(event.from.pathname) && LIST_PATH.test(event.to.pathname);
  // the feed itself comes back, with the rows that had been scrolled to, or there would be nothing at that depth to return to
  const restored = closing && list && shownIndex > historyIndex() ? list : undefined;
  const opened = event.from.pathname;
  const swap = event.swap;
  event.swap = () => {
    swap();
    // the swap takes the new page's attributes, and the slide is drawn after it
    root.dataset.slide = slide;
    // a smooth scroll to the restored place would still be running as the page slides in
    root.style.scrollBehavior = "auto";
    if (restored?.feed) document.querySelector("[data-activity-widget]")?.replaceWith(restored.feed);
  };
  document.addEventListener(
    "astro:after-swap",
    () => {
      root.style.scrollBehavior = "";
      if (restored)
        document.querySelector<HTMLElement>(`[data-active] a[href="${opened}"]`)?.focus({ preventScroll: true });
    },
    { once: true },
  );
  if (closing) list = undefined;
  void event.viewTransition.finished.finally(() => {
    if (root.dataset.slide === slide) delete root.dataset.slide;
  });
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

  const swipe = sidewaysSwipe();
  window.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey) return;
      const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY) && !scrollsSideways(event.target, document.body);
      // or the browser takes the swipe for its own way back
      if (sideways && event.deltaX < 0 && event.cancelable) event.preventDefault();
      const pixels = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerWidth : 1);
      if (swipe.step(sideways ? pixels : 0, event.timeStamp) < 0) leave();
    },
    { passive: false, signal },
  );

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
  if (list) list.html ??= fetchPage(list.href);
  document.addEventListener("astro:before-swap", followArticle(page), { once: true });
});
