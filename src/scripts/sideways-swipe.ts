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

/** Something inside `within`, such as a wide score or a code block, that takes the sideways scroll for itself. */
export function scrollsSideways(target: EventTarget | null, within: HTMLElement): boolean {
  for (
    let element = target instanceof Element ? target : null;
    element && element !== within;
    element = element.parentElement
  )
    if (element.scrollWidth > element.clientWidth && /auto|scroll/.test(getComputedStyle(element).overflowX))
      return true;
  return false;
}
