/** a touch belongs to the page's own scrolling until it has moved this far sideways */
const DRAG_PX = 10;
/** the strips along the edges where a phone's own gestures start */
const EDGE_PX = 24;
/** letting go past this much of the screen, or flicking this fast, goes through with it */
const DRAG_SHARE = 0.35;
const FLICK_PX_PER_MS = 0.5;

interface Drag {
  /** the way the finger moves: 1 to the right, -1 to the left */
  direction: 1 | -1;
  moving: HTMLElement[];
  /** whether a touch that starts here may become a drag */
  starts(target: Element): boolean;
  /** the drag went far enough; what was moved is left where the finger let go */
  go(): void;
  signal: AbortSignal;
}

/** Lets a finger pull the page aside to the next one, or let go early and have it settle back. */
export function followDrag({ direction, moving, starts, go, signal }: Drag): void {
  const root = document.documentElement;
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
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    place(0, still ? "" : "transform 250ms var(--ease-out)");
    delete root.dataset.pageDrag;
  }

  window.addEventListener(
    "touchstart",
    (event) => {
      if (dragging) settle();
      dragging = false;
      const touch = event.touches[0];
      const fromEdge = direction > 0 ? touch.clientX : innerWidth - touch.clientX;
      const ours =
        event.touches.length === 1 && fromEdge > EDGE_PX && event.target instanceof Element && starts(event.target);
      start = ours ? { x: touch.clientX, y: touch.clientY } : undefined;
    },
    { passive: true, signal },
  );
  window.addEventListener(
    "touchmove",
    (event) => {
      if (!start || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const x = (touch.clientX - start.x) * direction;
      const y = touch.clientY - start.y;
      if (!dragging) {
        if (Math.abs(x) < DRAG_PX && Math.abs(y) < DRAG_PX) return;
        if (x < Math.abs(y) || !event.cancelable) {
          start = undefined;
          return;
        }
        dragging = true;
        root.dataset.pageDrag = "";
        last = { x, at: event.timeStamp };
      }
      event.preventDefault();
      if (event.timeStamp > last.at) speed = (x - last.x) / (event.timeStamp - last.at);
      last = { x, at: event.timeStamp };
      place(Math.max(0, x) * direction);
    },
    { passive: false, signal },
  );
  function release(event: TouchEvent): void {
    if (!dragging) return;
    dragging = false;
    start = undefined;
    // a finger that stopped before lifting isn't flicking
    const flicked = speed > FLICK_PX_PER_MS && event.timeStamp - last.at < 100;
    if (event.type === "touchend" && speed >= 0 && (flicked || last.x > innerWidth * DRAG_SHARE)) go();
    else settle();
  }
  window.addEventListener("touchend", release, { passive: true, signal });
  window.addEventListener("touchcancel", release, { passive: true, signal });
}
