import { followDrag } from "./sideways-drag";
import { EDITABLE } from "./vertical-stops";
import { wheelGesture } from "./wheel-gesture";

/** A nudge this far on a trackpad is enough, as it is down to the feed. */
const SWIPE_PX = 24;
/** a wheel still for this long has ended its swipe */
const REST_MS = 150;
/** Controls that use the arrows and drags themselves. */
export const OWN_MOVES = "video, audio, [role='slider'], [role='tablist'], [role='menu'], [role='listbox']";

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
  area: HTMLElement;
  /** The strip the swipe moves, whose own sideways scroll doesn't count. */
  within?(target: Element): Element;
  /** A page outside the strip follows the finger until it is let go. */
  drag(direction: number): HTMLElement[] | undefined;
  step(direction: number): void;
  signal: AbortSignal;
}

const areas = new Set<SwipeArea>();
/** One for the site, so the momentum of a swipe that opened a page doesn't take another step there. */
const shared = sidewaysSwipe();
let claimedAt = Number.NEGATIVE_INFINITY;

function stripInside(target: Element, within: Element): Element | undefined {
  for (let el: Element | null = target; el && el !== within; el = el.parentElement)
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return el;
}

function canScroll(strip: Element, direction: number): boolean {
  return direction < 0 ? strip.scrollLeft > 1 : strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1;
}

/** Keep even a swipe toward a dead end out of browser history. Only a strip with room to scroll needs the default. */
export function followWheel(event: WheelEvent): void {
  if (event.defaultPrevented || event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
    shared.step(0, event.timeStamp);
    return;
  }
  const target = event.target instanceof Element ? event.target : document.documentElement;
  const found = [...areas].find(({ area }) => area.contains(target));
  const within = found?.within?.(target) ?? found?.area ?? document.documentElement;
  const strip = stripInside(target, within);
  const scrolls = strip && canScroll(strip, Math.sign(event.deltaX));
  if (!scrolls && event.cancelable) event.preventDefault();
  // The swipe that carried a strip to its end is used up there. Only a fresh swipe goes on past it.
  if (strip && (scrolls || !strip.hasAttribute("data-leads-on") || event.timeStamp - claimedAt < REST_MS)) {
    claimedAt = event.timeStamp;
    shared.step(0, event.timeStamp);
    return;
  }
  const pixels = event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerWidth : 1);
  const direction = shared.step(pixels, event.timeStamp);
  if (direction && document.documentElement.dataset.slide === undefined && !target.closest(EDITABLE))
    found?.step(direction);
}

/** Trackpad and touch both follow the same routes, including when the swipe starts at the screen edge. */
export function onSwipe(swipe: SwipeArea): void {
  const { area, signal, step } = swipe;
  areas.add(swipe);
  signal.addEventListener("abort", () => areas.delete(swipe), { once: true });
  const within = (target: Element) => swipe.within?.(target) ?? area;
  followDrag({
    area,
    signal,
    excluded(target, inward) {
      if (target.closest(EDITABLE) || target.closest(OWN_MOVES)) return true;
      const strip = stripInside(target, within(target));
      return !!strip && (!strip.hasAttribute("data-leads-on") || (inward !== 0 && canScroll(strip, inward)));
    },
    moving(target, direction, edge) {
      const track = within(target);
      const strip = stripInside(target, track);
      if (strip && canScroll(strip, direction)) return undefined;
      const page = swipe.drag(direction);
      if (page) return page;
      // Native touch scrolling moves the screens and columns. A reserved edge or a touch above the strip needs a step.
      if (!edge && canScroll(track, direction) && /auto|scroll/.test(getComputedStyle(track).overflowX))
        return undefined;
      return [];
    },
    go: step,
  });
}
