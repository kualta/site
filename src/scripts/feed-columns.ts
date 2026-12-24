import { FEED_COLUMNS, type FeedColumn, readFeedColumn } from "@/lib/activity/articles";
import { narrowToPosts } from "./feed-posts";
import { isForPage, wayOf } from "./keys";
import { followDrag } from "./sideways-drag";
import { onSwipe, scrollsSideways } from "./sideways-swipe";
import { EDITABLE } from "./vertical-stops";
import { warmPage } from "./warm-pages";

/**
 * The feed is a strip of columns, everything and then the articles, moved between like the screens above it: a swipe,
 * the pills, the arrows at the sides or the arrow keys. Before the first are the stories, and past the articles is the
 * article being looked at, each a page of its own. The columns share the page's one vertical scroll, so while the
 * strip moves, the other columns are shifted to show the place they were left at, and the page takes that place over on arrival.
 */
const REST_MS = 120;
/** how long a slide that was asked for may take to start */
const START_MS = 500;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function followColumns(widget: HTMLElement, track: HTMLElement): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const panes = new Map(
    [...track.querySelectorAll<HTMLElement>("[data-feed-pane]")].map((pane) => [
      readFeedColumn(pane.dataset.feedPane),
      pane,
    ]),
  );
  const shifts = new Map<FeedColumn, number>();

  let current = readFeedColumn(widget.dataset.feedColumn);
  /** the column the page's height and scroll belong to; `current` runs ahead of it during a slide */
  let settled = FEED_COLUMNS.find((column) => panes.get(column)?.hasAttribute("data-active")) ?? current;
  /** the first column shows its posts alone */
  let postsOnly = widget.hasAttribute("data-feed-posts");
  let sliding = false;
  let heading: FeedColumn | undefined;
  let focusOnArrival = false;
  let rest: number | undefined;

  const offsetOf = (column: FeedColumn) => FEED_COLUMNS.indexOf(column) * track.clientWidth;
  const nearest = () => FEED_COLUMNS[Math.round(track.scrollLeft / Math.max(1, track.clientWidth))] ?? current;

  /** the pill that is on; with everything showing, none is */
  function chosen(): string | undefined {
    if (current !== "all") return current;
    return postsOnly ? "posts" : undefined;
  }

  function mark(): void {
    widget.dataset.feedColumn = current;
    widget.toggleAttribute("data-feed-posts", postsOnly);
    for (const [column, pane] of panes) pane.inert = column !== current;
    for (const pill of widget.querySelectorAll<HTMLElement>("[data-feed-filter]")) {
      const on = pill.dataset.feedFilter === chosen();
      pill.classList.toggle("is-on", on);
      pill.setAttribute("aria-pressed", String(on));
    }
  }

  function turnTo(column: FeedColumn): void {
    if (column === current) return;
    current = column;
    mark();
    document.dispatchEvent(new CustomEvent("feed:column"));
  }

  /** The pane itself stays put: a browser doesn't snap to one that is shifted out of the strip. */
  function shiftRows(pane: HTMLElement, shift: number): void {
    const rows = pane.firstElementChild as HTMLElement;
    rows.style.transform = shift ? `translateY(${shift}px)` : "";
  }

  /** With the pills in view every column starts under them; past them, each is where it was left. */
  function lineUp(): void {
    if (sliding) return;
    const top = track.getBoundingClientRect().top + window.scrollY;
    for (const [column, pane] of panes) {
      // a column that had not been read past them yet is entered at `top` itself
      const place = window.scrollY < top - 1 ? window.scrollY : Math.max(Number(pane.dataset.place ?? 0), top);
      const shift = column === settled ? 0 : window.scrollY - place;
      shifts.set(column, shift);
      shiftRows(pane, shift);
    }
  }

  function settle(): void {
    window.clearTimeout(rest);
    const column = nearest();
    // a finger is holding the strip between two columns
    if (Math.abs(track.scrollLeft - offsetOf(column)) > 2) return;
    sliding = false;
    heading = undefined;
    turnTo(column);
    const pane = panes.get(column);
    if (column !== settled && pane) {
      const left = panes.get(settled);
      if (left) left.dataset.place = String(window.scrollY);
      const place = window.scrollY - (shifts.get(column) ?? 0);
      left?.removeAttribute("data-active");
      pane.setAttribute("data-active", "");
      shiftRows(pane, 0);
      settled = column;
      track.scrollTop = 0;
      window.scrollTo({ top: place, behavior: "instant" });
    }
    nameArticle();
    if (focusOnArrival) pane?.focus({ preventScroll: true });
    focusOnArrival = false;
  }

  function show(column: FeedColumn | undefined, fromKeyboard = false, instant = reducedMotion()): void {
    if (!column || column === current) return;
    lineUp();
    sliding = true;
    heading = column;
    focusOnArrival = fromKeyboard;
    turnTo(column);
    track.scrollTo({ left: offsetOf(column), behavior: instant ? "instant" : "smooth" });
    window.clearTimeout(rest);
    if (instant) settle();
    else rest = window.setTimeout(settle, START_MS);
  }

  /** The posts dissolve the rest of the feed around them, so nothing slides unless another column is showing. */
  function showPosts(only: boolean): void {
    if (only === postsOnly) return;
    postsOnly = only;
    mark();
    const list = panes.get("all")?.querySelector<HTMLElement>("[data-activity-list]");
    if (list) void narrowToPosts(list, only, current === "all" && !reducedMotion());
    document.dispatchEvent(new CustomEvent("feed:column"));
  }

  function press(filter: string | undefined): void {
    // pressing the pill that is on takes it off, which leaves everything
    const off = filter === chosen();
    if (filter === "posts" || off) {
      showPosts(!off);
      show("all");
    } else {
      show(readFeedColumn(filter));
    }
  }

  const beforeFeed = widget.querySelector<HTMLAnchorElement>("[data-before-feed]");
  const nextArticle = widget.querySelector<HTMLAnchorElement>("[data-next-article]");

  /** Fetches the articles whose cards are on screen, or nearly, so that whichever is opened is already here. */
  function warmArticles(): void {
    if (window.scrollY <= innerHeight / 2) return;
    for (const card of panes.get(current)?.querySelectorAll<HTMLAnchorElement>("a[data-article-title]") ?? []) {
      const { top, bottom } = card.getBoundingClientRect();
      if (bottom > 0 && top < innerHeight * 1.25) warmPage(card.href);
    }
  }

  /**
   * Names the article a step to the right would open. The line it is picked at runs down the window as the list is
   * scrolled through, so that the first and the last get their turn however tall the window is.
   */
  function nameArticle(): void {
    warmArticles();
    if (current !== "articles" || !nextArticle) return;
    const cards = [...(panes.get("articles")?.querySelectorAll<HTMLAnchorElement>("a[data-article-title]") ?? [])];
    if (!cards.length) return;
    const from = track.getBoundingClientRect().top + window.scrollY - innerHeight / 4;
    const until = document.documentElement.scrollHeight - innerHeight;
    const through = Math.min(1, Math.max(0, (window.scrollY - from) / Math.max(1, until - from)));
    const top = Math.max(0, track.getBoundingClientRect().top);
    const line = top + through * (innerHeight - top);
    const card = cards.find((one) => one.getBoundingClientRect().bottom >= line) ?? cards[cards.length - 1];
    if (nextArticle.pathname === card.pathname) return;
    nextArticle.href = card.pathname;
    const name = nextArticle.querySelector("span");
    if (!name) return;
    name.textContent = card.dataset.articleTitle ?? "";
    if (!reducedMotion())
      name.animate({ opacity: [0, 1], filter: ["blur(3px)", "blur(0)"] }, { duration: 220, easing: "ease-out" });
  }

  /** The page that opens off the side of a column, if one does. */
  function pageBeside(by: number): HTMLAnchorElement | null {
    if (by < 0) return current === FEED_COLUMNS[0] ? beforeFeed : null;
    return current === "articles" ? nextArticle : null;
  }

  /** One column over, or on into the page past the last one. */
  function step(by: number, fromKeyboard = false): void {
    const column = FEED_COLUMNS[FEED_COLUMNS.indexOf(current) + by];
    if (column) show(column, fromKeyboard);
    else if (!sliding) pageBeside(by)?.click();
  }

  mark();
  track.scrollLeft = offsetOf(current);
  settle();

  track.addEventListener("touchstart", lineUp, { passive: true, signal });
  track.addEventListener(
    "scroll",
    () => {
      lineUp();
      sliding = true;
      if (!heading) turnTo(nearest());
      window.clearTimeout(rest);
      rest = window.setTimeout(settle, REST_MS);
    },
    { passive: true, signal },
  );
  track.addEventListener("scrollend", settle, { signal });

  widget.addEventListener(
    "click",
    (event) => {
      const control = event.target instanceof Element && event.target.closest<HTMLElement>("[data-feed-filter], [data-feed-to]");
      if (!control) return;
      const { feedTo, feedFilter } = control.dataset;
      // the arrow that was pressed goes away with its column, so a keyboard's focus moves on; a pill keeps it
      if (feedTo) show(readFeedColumn(feedTo), event.detail === 0);
      else press(feedFilter);
    },
    { signal },
  );

  document.addEventListener(
    "feed:show",
    (event) => {
      const { column, instant } = (event as CustomEvent<{ column: FeedColumn; instant: boolean }>).detail;
      show(column, false, instant || reducedMotion());
    },
    { signal },
  );
  window.addEventListener("scroll", nameArticle, { passive: true, signal });
  window.addEventListener("resize", nameArticle, { passive: true, signal });

  for (const by of [-1, 1] as const)
    followDrag({
      // the page to the left comes in as the finger pulls to the right
      direction: by < 0 ? 1 : -1,
      moving: [widget],
      starts: (target) =>
        !sliding &&
        pageBeside(by) !== null &&
        widget.contains(target) &&
        !target.closest(EDITABLE) &&
        !scrollsSideways(target, track.contains(target) ? track : widget),
      go: () => pageBeside(by)?.click(),
      signal,
    });

  onSwipe({
    area: widget,
    within: (target) => (track.contains(target) ? track : widget),
    leads: () => true,
    step,
    signal,
  });

  window.addEventListener(
    "keydown",
    (event) => {
      const way = wayOf(event);
      // above the feed the keys belong to the screens
      if ((way !== "left" && way !== "right") || !isForPage(event) || window.scrollY <= innerHeight / 2) return;
      event.preventDefault();
      if (!event.repeat) step(way === "left" ? -1 : 1, true);
    },
    { signal },
  );

  return () => {
    window.clearTimeout(rest);
    listeners.abort();
    // the feed is kept for the way back, and it comes back to where it stood
    widget.style.transform = "";
  };
}

document.addEventListener("astro:page-load", () => {
  const widget = document.querySelector<HTMLElement>("[data-activity-widget]");
  const track = widget?.querySelector<HTMLElement>("[data-feed-track]");
  if (!widget || !track) return;
  document.addEventListener("astro:before-swap", followColumns(widget, track), { once: true });
});
