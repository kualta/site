import { navigate } from "astro:transitions/client";
import { scrollsSideways, sidewaysSwipe } from "./sideways-swipe";
import { EDITABLE } from "./vertical-stops";

/**
 * An article is the screen to the right of the feed: opening one slides the page over to it, and a swipe, a drag, the
 * left arrow or the back button slides back to the feed as it was left. The slide itself is a view transition, drawn
 * in globals.css for the way `data-article-slide` says the page is moving.
 */
const ARTICLE_PATH = /^\/posts\/(?!tags\/)[^/]+\/?$/;
const LIST_PATH = /^\/(?:feed|posts)?$/;
const LIST_URL = "/posts";

/** a touch belongs to the page's own scrolling until it has moved this far sideways */
const DRAG_PX = 10;
/** the strip along the edge where a phone's own back gesture starts */
const EDGE_PX = 24;
/** letting go past this much of the screen, or flicking this fast, goes back */
const DRAG_SHARE = 0.35;
const FLICK_PX_PER_MS = 0.5;

type Slide = "open" | "close";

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
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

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
  let slide: Slide | undefined;
  if (document.querySelector("[data-screens]") && ARTICLE_PATH.test(to.pathname)) slide = "open";
  else if (ARTICLE_PATH.test(from.pathname) && LIST_PATH.test(to.pathname)) slide = "close";
  if (!slide) {
    delete root.dataset.articleSlide;
    // from one article to another, the feed is still where back leads
    if (!ARTICLE_PATH.test(to.pathname)) list = undefined;
    return;
  }
  root.dataset.articleSlide = slide;

  if (slide === "open") {
    list = {
      // a traversal has already moved the address on to the article
      href: navigationType === "traverse" ? LIST_URL : location.href,
      index: shownIndex,
      feed: document.querySelector("[data-activity-widget]"),
    };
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
  const slide = root.dataset.articleSlide;
  if (!slide) return;
  // the feed itself comes back, with the rows that had been scrolled to, or there would be nothing at that depth to return to
  const restored = slide === "close" && list && shownIndex > historyIndex() ? list : undefined;
  const opened = event.from.pathname;
  const swap = event.swap;
  event.swap = () => {
    swap();
    // the swap takes the new page's attributes, and the slide is drawn after it
    root.dataset.articleSlide = slide;
    // a smooth scroll to the restored place would still be running as the page slides in
    root.style.scrollBehavior = "auto";
    if (restored?.feed) document.querySelector("[data-activity-widget]")?.replaceWith(restored.feed);
  };
  document.addEventListener(
    "astro:after-swap",
    () => {
      root.style.scrollBehavior = "";
      if (restored)
        document.querySelector<HTMLElement>(`#activity a[href="${opened}"]`)?.focus({ preventScroll: true });
    },
    { once: true },
  );
  if (slide === "close") list = undefined;
  void event.viewTransition.finished.finally(() => {
    if (root.dataset.articleSlide === slide) delete root.dataset.articleSlide;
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
      if (event.key !== "ArrowLeft" && event.key !== "Escape") return;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest(EDITABLE)) return;
      if (document.querySelector("dialog[open]")) return;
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

  let start: { x: number; y: number } | undefined;
  let dragging = false;
  let last = { x: 0, at: 0 };
  let speed = 0;

  function place(x: number, transition = ""): void {
    for (const element of moving) {
      element.style.transition = transition;
      element.style.transform = x ? `translateX(${x}px)` : "";
    }
  }

  function settle(): void {
    place(0, reducedMotion() ? "" : "transform 250ms var(--ease-out)");
    delete root.dataset.articleDrag;
  }

  window.addEventListener(
    "touchstart",
    (event) => {
      if (dragging) settle();
      dragging = false;
      const touch = event.touches[0];
      const ours =
        event.touches.length === 1 &&
        touch.clientX > EDGE_PX &&
        event.target instanceof Element &&
        !event.target.closest(EDITABLE) &&
        !scrollsSideways(event.target, document.body);
      start = ours ? { x: touch.clientX, y: touch.clientY } : undefined;
    },
    { passive: true, signal },
  );
  window.addEventListener(
    "touchmove",
    (event) => {
      if (!start || leaving || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const x = touch.clientX - start.x;
      const y = touch.clientY - start.y;
      if (!dragging) {
        if (Math.abs(x) < DRAG_PX && Math.abs(y) < DRAG_PX) return;
        if (x < Math.abs(y) || !event.cancelable) {
          start = undefined;
          return;
        }
        dragging = true;
        root.dataset.articleDrag = "";
        last = { x, at: event.timeStamp };
      }
      event.preventDefault();
      if (event.timeStamp > last.at) speed = (x - last.x) / (event.timeStamp - last.at);
      last = { x, at: event.timeStamp };
      place(Math.max(0, x));
    },
    { passive: false, signal },
  );
  function release(event: TouchEvent): void {
    if (!dragging || leaving) return;
    dragging = false;
    start = undefined;
    // a finger that stopped before lifting isn't flicking
    const flicked = speed > FLICK_PX_PER_MS && event.timeStamp - last.at < 100;
    if (event.type === "touchend" && speed >= 0 && (flicked || last.x > innerWidth * DRAG_SHARE)) leave();
    else settle();
  }
  window.addEventListener("touchend", release, { passive: true, signal });
  window.addEventListener("touchcancel", release, { passive: true, signal });

  return () => listeners.abort();
}

document.addEventListener("astro:page-load", () => {
  shownIndex = historyIndex();
  const page = document.querySelector<HTMLElement>("[data-article-page]");
  if (!page) return;
  if (list) list.html ??= fetchPage(list.href);
  document.addEventListener("astro:before-swap", followArticle(page), { once: true });
});
