import { FEED_COLUMNS, type FeedColumn, readFeedColumn } from "@/lib/activity/articles";
import { scrollsSideways, sidewaysSwipe } from "./sideways-swipe";
import { EDITABLE } from "./vertical-stops";

/**
 * The feed is a strip of columns side by side, moved between like the screens above it: a swipe, the pills, the
 * arrows at the sides or the arrow keys. They share the page's one vertical scroll, so while the strip moves, the
 * other columns are shifted to show the place they were left at, and the page takes that place over on arrival.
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
  let sliding = false;
  let heading: FeedColumn | undefined;
  let focusOnArrival = false;
  let rest: number | undefined;

  const offsetOf = (column: FeedColumn) => FEED_COLUMNS.indexOf(column) * track.clientWidth;
  const nearest = () => FEED_COLUMNS[Math.round(track.scrollLeft / Math.max(1, track.clientWidth))] ?? current;

  function mark(): void {
    widget.dataset.feedColumn = current;
    for (const [column, pane] of panes) pane.inert = column !== current;
    for (const pill of widget.querySelectorAll<HTMLElement>("[data-feed-filter]")) {
      const on = pill.dataset.feedFilter === current;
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
    if (focusOnArrival) pane?.focus({ preventScroll: true });
    focusOnArrival = false;
  }

  function show(column: FeedColumn | undefined, fromKeyboard = false): void {
    if (!column || column === current) return;
    lineUp();
    sliding = true;
    heading = column;
    focusOnArrival = fromKeyboard;
    turnTo(column);
    const instant = reducedMotion();
    track.scrollTo({ left: offsetOf(column), behavior: instant ? "instant" : "smooth" });
    window.clearTimeout(rest);
    if (instant) settle();
    else rest = window.setTimeout(settle, START_MS);
  }

  const beside = (step: number) => FEED_COLUMNS[FEED_COLUMNS.indexOf(current) + step];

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
      // the arrow that was pressed goes away with its column, so a keyboard's focus moves on; a pill keeps it
      const arrow = control.dataset.feedTo;
      show(readFeedColumn(arrow ?? control.dataset.feedFilter), Boolean(arrow) && event.detail === 0);
    },
    { signal },
  );

  const swipe = sidewaysSwipe();
  widget.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey) return;
      const within = event.target instanceof Node && track.contains(event.target) ? track : widget;
      const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY) && !scrollsSideways(event.target, within);
      if (sideways && event.cancelable) event.preventDefault();
      const pixels = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerWidth : 1);
      const step = swipe.step(sideways ? pixels : 0, event.timeStamp);
      if (step) show(beside(step));
    },
    { passive: false, signal },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest(EDITABLE)) return;
      // above the feed the arrows belong to the screens
      if (document.querySelector("dialog[open]") || window.scrollY <= innerHeight / 2) return;
      event.preventDefault();
      show(beside(event.key === "ArrowLeft" ? -1 : 1), true);
    },
    { signal },
  );

  return () => {
    window.clearTimeout(rest);
    listeners.abort();
  };
}

document.addEventListener("astro:page-load", () => {
  const widget = document.querySelector<HTMLElement>("[data-activity-widget]");
  const track = widget?.querySelector<HTMLElement>("[data-feed-track]");
  if (!widget || !track) return;
  document.addEventListener("astro:before-swap", followColumns(widget, track), { once: true });
});
