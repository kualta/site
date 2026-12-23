import { wheelGesture } from "./wheel-gesture";

const INTENT_PX = 8;
/** Where keys and drags belong to what is focused or open, not to the page. */
export const EDITABLE =
  'input, textarea, select, [contenteditable], dialog[open], [role="dialog"], [popover]:popover-open';

export type Stop = "links" | "home" | "feed";

interface Stops {
  /** the stops on either side of the boundary a scroll this way would cross, if it would cross one */
  crossing(direction: number): { from: Stop; to: Stop } | undefined;
  go(stop: Stop): void;
}

function excluded(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target.closest(EDITABLE)) return true;
  for (let element: Element | null = target; element && element !== document.body; element = element.parentElement) {
    if (element.matches("[data-screen-deck]")) continue;
    if (element.scrollHeight > element.clientHeight && /auto|scroll/.test(getComputedStyle(element).overflowY))
      return true;
  }
  return false;
}

/**
 * Links, name and feed are stacked with a stop at each. One swipe crosses one boundary, however hard it was; away
 * from the boundaries the page scrolls as usual.
 */
export function followVerticalStops({ crossing, go }: Stops): () => void {
  const listeners = new AbortController();
  const options = { passive: false, signal: listeners.signal } as const;
  const gesture = wheelGesture();
  let held: { from: Stop; to: Stop; forward: number } | undefined;
  let direction = 0;
  let intent = 0;

  function release(): void {
    held = undefined;
    direction = 0;
    intent = 0;
  }

  function caught(next: number): boolean {
    if (!held) {
      const stops = crossing(next);
      if (!stops) return false;
      held = { ...stops, forward: next };
    }
    if (direction !== next) {
      direction = next;
      // Retarget immediately on reversal; no queued transition can push back.
      go(next === held.forward ? held.to : held.from);
    }
    return true;
  }

  window.addEventListener(
    "wheel",
    (event) => {
      if (event.defaultPrevented || !event.cancelable || event.deltaY === 0) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || excluded(event.target)) return;
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
      const size = Math.abs(pixels);
      const next = Math.sign(pixels);
      if (gesture.rested(event.timeStamp) || (held && gesture.renewed(size, event.timeStamp))) release();
      intent = Math.sign(intent) === next ? intent + pixels : pixels;
      if (!held && !crossing(next)) return;
      // Held from its first pixel: a browser that is allowed to start scrolling keeps the whole swipe, momentum included.
      event.preventDefault();
      if (!held && Math.abs(intent) < INTENT_PX) return;
      if (!held) gesture.begin(size, event.timeStamp);
      caught(next);
    },
    options,
  );

  let startX = 0;
  let startY = 0;
  let lastY = 0;
  let owned = false;
  let ignored = false;
  window.addEventListener(
    "touchstart",
    (event) => {
      release();
      const touch = event.touches[0];
      ignored = event.touches.length !== 1 || excluded(event.target);
      owned = false;
      startX = touch?.clientX ?? 0;
      startY = lastY = touch?.clientY ?? 0;
    },
    { passive: true, signal: listeners.signal },
  );
  window.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length !== 1 || ignored || !event.cancelable) return;
      const touch = event.touches[0];
      const moved = startY - touch.clientY;
      const delta = lastY - touch.clientY;
      lastY = touch.clientY;
      if (!owned && (Math.abs(moved) < INTENT_PX || Math.abs(touch.clientX - startX) > Math.abs(moved))) return;
      if (delta && caught(Math.sign(delta))) owned = true;
      // one drag crosses once: it stays held, resting or not, until the finger lifts
      if (owned) event.preventDefault();
    },
    options,
  );
  window.addEventListener("touchend", release, { passive: true, signal: listeners.signal });
  window.addEventListener("touchcancel", release, { passive: true, signal: listeners.signal });

  return () => listeners.abort();
}
