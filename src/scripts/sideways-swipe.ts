import { wheelGesture } from "./wheel-gesture";

/** A nudge this far on a trackpad is enough, as it is down to the feed. */
const SWIPE_PX = 24;

export interface SidewaysSwipe {
  /**
   * The way to step for this event, or 0; ask once for every wheel event, with 0 for one that is not sideways.
   *
   * A swipe steps once, however long it is drawn out. A rest, a swipe back or a second push frees the next step.
   */
  step(delta: number, now: number): number;
}

export function sidewaysSwipe(): SidewaysSwipe {
  const gesture = wheelGesture();
  let travelled = 0;
  let stepped = 0;

  function step(delta: number, now: number): number {
    const direction = Math.sign(delta);
    const size = Math.abs(delta);
    if (gesture.rested(now) || (stepped && direction === stepped && gesture.pickedUp(size, now))) {
      travelled = 0;
      stepped = 0;
    }
    if (!direction) return 0;
    travelled = Math.sign(travelled) === direction ? travelled + delta : delta;
    if (direction === stepped || Math.abs(travelled) < SWIPE_PX) return 0;
    stepped = direction;
    gesture.begin(size, now);
    return direction;
  }

  return { step };
}

interface SwipeArea {
  /** where a swipe has to start */
  area: Element;
  /** the strip the swipe moves, whose own sideways scroll doesn't count; the area itself when left out */
  within?(target: Element): Element;
  /** whether there is anywhere to go this way; where there isn't, the swipe is left to the browser */
  leads(direction: number): boolean;
  step(direction: number): void;
  signal: AbortSignal;
}

const areas = new Set<SwipeArea>();
/** one for the site, so that the momentum of a swipe that opened a page doesn't take another step there */
let shared: SidewaysSwipe | undefined;

function followWheel(event: WheelEvent): void {
  if (!shared) return;
  const target = event.target instanceof Element ? event.target : null;
  const found = [...areas].find(({ area }) => target && area.contains(target));
  const within = found && target ? (found.within?.(target) ?? found.area) : undefined;
  const sideways =
    !event.defaultPrevented &&
    !event.ctrlKey &&
    Math.abs(event.deltaX) > Math.abs(event.deltaY) &&
    !(within && scrollsSideways(target, within));
  const pixels = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerWidth : 1);
  const leads = found?.leads(Math.sign(pixels));
  if (sideways && leads && event.cancelable) event.preventDefault();
  const direction = shared.step(sideways ? pixels : 0, event.timeStamp);
  // while a page slides in, what is left of the swipe is only used up
  if (direction && leads && document.documentElement.dataset.slide === undefined) found?.step(direction);
}

/** Steps once for every sideways swipe on a trackpad that starts in the area. */
export function onSwipe(area: SwipeArea): void {
  if (!shared) {
    shared = sidewaysSwipe();
    window.addEventListener("wheel", followWheel, { passive: false });
  }
  areas.add(area);
  area.signal.addEventListener("abort", () => areas.delete(area), { once: true });
}

/** Something inside `within`, such as a wide score or a code block, that takes the sideways scroll for itself. */
export function scrollsSideways(target: EventTarget | null, within: Element): boolean {
  for (
    let element = target instanceof Element ? target : null;
    element && element !== within;
    element = element.parentElement
  )
    if (element.scrollWidth > element.clientWidth && /auto|scroll/.test(getComputedStyle(element).overflowX))
      return true;
  return false;
}
