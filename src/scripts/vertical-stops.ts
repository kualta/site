import { type WheelGesture, wheelGesture } from "./wheel-gesture";

const INTENT_PX = 8;
/** Where keys and drags belong to what is focused or open, not to the page. */
export const EDITABLE =
  'input, textarea, select, [contenteditable], dialog[open], [role="dialog"], [popover]:popover-open';

interface Crossing<Stop> {
  from: Stop;
  to: Stop;
  /** only for a swipe that starts at the boundary, so that reading to the end of a page doesn't leave it */
  fresh?: boolean;
}

interface Stops<Stop> {
  /** the stops on either side of the boundary a scroll this way would cross, if it would cross one */
  crossing(direction: number): Crossing<Stop> | undefined;
  go(stop: Stop): void;
}

/** One wheel gesture for the site: its momentum can outlast the page it began on, and must not cross a second stop. */
let shared: WheelGesture | undefined;
/** what the gesture has crossed, and for which page */
let held: { stops: unknown; back(): void; on(): void; forward: number } | undefined;
let page:
  | { wheel(event: WheelEvent, direction: number, pixels: number): void; stops: unknown; begin(): void }
  | undefined;

function excluded(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target.closest(EDITABLE)) return true;
  for (let element: Element | null = target; element && element !== document.body; element = element.parentElement) {
    if (element.matches("[data-contacts-scroll], [data-score-scroll]")) continue;
    if (element.scrollHeight > element.clientHeight && /auto|scroll/.test(getComputedStyle(element).overflowY))
      return true;
  }
  return false;
}

function release(): void {
  held = undefined;
  page?.begin();
}

function followWheel(event: WheelEvent): void {
  if (!shared || event.defaultPrevented || !event.cancelable || event.deltaY === 0) return;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
  const size = Math.abs(pixels);
  if (shared.rested(event.timeStamp) || (held && shared.renewed(size, event.timeStamp))) release();
  // nor does a swipe that begins while a page is still sliding in belong to it
  if (document.documentElement.dataset.slide !== undefined)
    held ??= { stops: undefined, on() {}, back() {}, forward: Math.sign(pixels) };
  if (held && held.stops !== page?.stops) {
    // what is left of the swipe that opened this page
    event.preventDefault();
    return;
  }
  if (!excluded(event.target)) page?.wheel(event, Math.sign(pixels), pixels);
}

/**
 * Stops above one another, such as the links, the name and the feed, or a page and the one a corridor leads down to.
 * One swipe crosses one boundary, however hard it was; away from the boundaries the page scrolls as usual.
 */
export function followVerticalStops<Stop>(stops: Stops<Stop>): () => void {
  const { crossing, go } = stops;
  const listeners = new AbortController();
  const { signal } = listeners;
  if (!shared) {
    shared = wheelGesture();
    window.addEventListener("wheel", followWheel, { passive: false });
  }
  const gesture = shared;
  let direction = 0;
  let intent = 0;
  /** the ways that led over a boundary as the swipe began */
  let open: number[] = [];

  function begin(): void {
    direction = 0;
    intent = 0;
    open = [-1, 1].filter((way) => crossing(way));
  }

  function ahead(next: number): Crossing<Stop> | undefined {
    const found = crossing(next);
    return found?.fresh && !open.includes(next) ? undefined : found;
  }

  function caught(next: number): boolean {
    if (!held) {
      const found = ahead(next);
      if (!found) return false;
      held = { stops, forward: next, on: () => go(found.to), back: () => go(found.from) };
    }
    if (direction !== next) {
      direction = next;
      // Retarget immediately on reversal; no queued transition can push back.
      if (next === held.forward) held.on();
      else held.back();
    }
    return true;
  }

  function wheel(event: WheelEvent, next: number, pixels: number): void {
    intent = Math.sign(intent) === next ? intent + pixels : pixels;
    if (!held && !ahead(next)) return;
    // Held from its first pixel: a browser that is allowed to start scrolling keeps the whole swipe, momentum included.
    event.preventDefault();
    if (!held && Math.abs(intent) < INTENT_PX) return;
    if (!held) gesture.begin(Math.abs(pixels), event.timeStamp);
    caught(next);
  }

  const own = { wheel, stops, begin };
  page = own;
  begin();

  let startX = 0;
  let lastY = 0;
  let owned = false;
  let ignored = true;
  window.addEventListener(
    "touchstart",
    (event) => {
      release();
      const touch = event.touches[0];
      ignored = event.touches.length !== 1 || excluded(event.target);
      owned = false;
      startX = touch?.clientX ?? 0;
      lastY = touch?.clientY ?? 0;
    },
    { passive: true, signal },
  );
  window.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length !== 1 || ignored) return;
      const touch = event.touches[0];
      const delta = lastY - touch.clientY;
      if (!owned) {
        const across = Math.abs(touch.clientX - startX);
        if (Math.max(across, Math.abs(delta)) < INTENT_PX) return;
        // Let a horizontal drag or a native scroll keep the entire gesture, even when it reaches an edge.
        if (across > Math.abs(delta) || !caught(Math.sign(delta))) {
          ignored = true;
          return;
        }
        owned = true;
      }
      if (event.cancelable) event.preventDefault();
      // Measure a reversal from the furthest point reached. A wobble on lift must not undo the swipe.
      if (Math.sign(delta) === direction) lastY = touch.clientY;
      else if (Math.abs(delta) >= INTENT_PX) {
        lastY = touch.clientY;
        caught(Math.sign(delta));
      }
    },
    { passive: false, signal },
  );
  window.addEventListener("touchend", release, { passive: true, signal });
  window.addEventListener("touchcancel", release, { passive: true, signal });

  return () => {
    if (page === own) page = undefined;
    listeners.abort();
  };
}
