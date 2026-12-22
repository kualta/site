/** A gesture and its momentum are over once the wheel has been still this long. */
const QUIET_MS = 150;
/** A swipe takes this long to reach its peak, before which speeding up says nothing. */
const RAMP_MS = 400;
/** Momentum takes over from a lifting finger after a dip, but a far shorter one than this. */
const FADE_MS = 150;
/** A wheel still turning this long after is being turned on purpose. */
const STEADY_MS = 1000;

export interface WheelGesture {
  /**
   * Whether the wheel rested before this event; ask once for every event. Goes by the events' own times, since a
   * timer would also run out while a busy page holds back events that were never apart.
   */
  rested(now: number): boolean;
  begin(size: number, now: number): void;
  /** Whether this event is a new push rather than the momentum of the one that began. */
  renewed(size: number, now: number): boolean;
}

/** Tells a trackpad's momentum, which only fades, from someone scrolling again before it has run out. */
export function wheelGesture(): WheelGesture {
  let lastAt = Number.NEGATIVE_INFINITY;
  let startedAt = 0;
  let peak = 0;
  let floor = 0;
  let strongAt = 0;

  function rested(now: number): boolean {
    const still = now - lastAt > QUIET_MS;
    lastAt = now;
    return still;
  }

  function begin(size: number, now: number): void {
    startedAt = now;
    peak = size;
    floor = size;
    strongAt = now;
  }

  function renewed(size: number, now: number): boolean {
    const age = now - startedAt;
    const faded = now - strongAt > FADE_MS;
    const pickedUp = age > RAMP_MS && faded && size > floor * 1.5 + 8;
    // a mouse wheel turned notch by notch never fades
    const steady = age >= STEADY_MS && size > 8 && size >= peak / 2;
    peak = Math.max(peak, size);
    if (size >= peak / 2) {
      strongAt = now;
      floor = size;
    } else {
      floor = Math.min(floor, size);
    }
    return pickedUp || steady;
  }

  return { rested, begin, renewed };
}
