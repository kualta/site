/** A touch belongs to the page's own scrolling until it has moved this far sideways. */
const DRAG_PX = 8;
const EDGE_PX = 20;
const DRAG_SHARE = 0.3;
const FLICK_PX_PER_MS = 0.5;

interface Drag {
  area: HTMLElement;
  /** A nested strip or a control keeps its own touches. */
  excluded(target: Element, inward: number): boolean;
  /** Elements to pull aside, an empty list to step on release, or undefined to let a strip scroll natively. */
  moving(target: Element, direction: number, edge: boolean): HTMLElement[] | undefined;
  go(direction: number): void;
  signal: AbortSignal;
}

/** Lets a finger pull the page aside to the next one, or let go early and have it settle back. */
export function followDrag({ area, excluded, moving, go, signal }: Drag): void {
  const root = document.documentElement;
  let start: { x: number; y: number; target: Element; edge: boolean } | undefined;
  let elements: HTMLElement[] | undefined;
  let direction = 0;
  let last = { x: 0, at: 0 };
  let speed = 0;

  function place(x: number, transition = ""): void {
    for (const element of elements ?? []) {
      element.style.transition = transition;
      element.style.transform = x ? `translateX(${x}px)` : "";
    }
  }

  function settle(): void {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    place(0, still ? "" : "transform 160ms var(--ease-out)");
    root.removeAttribute("data-page-drag");
  }

  root.addEventListener(
    "touchstart",
    (event) => {
      if (elements) settle();
      elements = undefined;
      start = undefined;
      if (event.defaultPrevented || event.touches.length !== 1) return;
      const { clientX: x, clientY: y } = event.touches[0];
      // At the edge of a wide link Chrome can deliver the touch to html instead of the panel under the finger.
      const target = event.target === root ? document.elementFromPoint(x, y) : event.target;
      if (!(target instanceof Element) || !area.contains(target)) return;
      const inward = x <= EDGE_PX ? -1 : x >= innerWidth - EDGE_PX ? 1 : 0;
      if (excluded(target, inward)) return;
      // iOS can reserve history navigation before the first move. Keep taps on controls and native strips intact.
      const edge =
        inward !== 0 &&
        CSS.supports("-webkit-touch-callout", "none") &&
        event.cancelable &&
        !target.closest("a[href], button, label, summary");
      if (edge) event.preventDefault();
      start = { x, y, target, edge };
      last = { x: 0, at: event.timeStamp };
      speed = 0;
    },
    { passive: false, signal },
  );
  window.addEventListener(
    "touchmove",
    (event) => {
      if (!start || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = start.x - touch.clientX;
      const dy = start.y - touch.clientY;
      if (!elements) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_PX) return;
        direction = Math.sign(dx);
        // A fresh swipe can stop a previous scroll's momentum without being cancelable itself.
        if (Math.abs(dx) > Math.abs(dy)) elements = moving(start.target, direction, start.edge);
        if (!elements) {
          start = undefined;
          return;
        }
        if (elements.length) root.dataset.pageDrag = "";
      }
      if (event.cancelable) event.preventDefault();
      const x = dx * direction;
      if (x < last.x && last.x - x < DRAG_PX) return;
      if (event.timeStamp > last.at) speed = (x - last.x) / (event.timeStamp - last.at);
      last = { x, at: event.timeStamp };
      place(-Math.max(0, x) * direction);
    },
    { passive: false, signal },
  );
  function release(event: TouchEvent): void {
    start = undefined;
    if (!elements) return;
    // a finger that stopped before lifting isn't flicking
    const flicked = speed > FLICK_PX_PER_MS && event.timeStamp - last.at < 100;
    if (event.type === "touchend" && speed >= 0 && (flicked || last.x > innerWidth * DRAG_SHARE)) go(direction);
    else settle();
    elements = undefined;
  }
  window.addEventListener("touchend", release, { passive: true, signal });
  window.addEventListener("touchcancel", release, { passive: true, signal });
}
