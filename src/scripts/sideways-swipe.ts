/** A swipe and its momentum are over once the wheel has been still this long. */
const QUIET_MS = 150;
/** A nudge this far on a trackpad is enough, as it is down to the feed. */
const SWIPE_PX = 24;

export interface SidewaysSwipe {
  /**
   * The way to step for this event, or 0; ask once for every wheel event, with 0 for one that is not sideways.
   *
   * A swipe steps once and then only a rest or a swipe back frees it. Its speed is no sign of a second one: a trackpad
   * dips and picks up again as the finger lifts and momentum takes over, which would carry one swipe over two screens.
   */
  step(delta: number, now: number): number;
}

export function sidewaysSwipe(): SidewaysSwipe {
  let lastAt = Number.NEGATIVE_INFINITY;
  let travelled = 0;
  let stepped = 0;

  function step(delta: number, now: number): number {
    if (now - lastAt > QUIET_MS) {
      travelled = 0;
      stepped = 0;
    }
    lastAt = now;
    if (!delta) return 0;
    const direction = Math.sign(delta);
    travelled = Math.sign(travelled) === direction ? travelled + delta : delta;
    if (direction === stepped || Math.abs(travelled) < SWIPE_PX) return 0;
    stepped = direction;
    return direction;
  }

  return { step };
}
