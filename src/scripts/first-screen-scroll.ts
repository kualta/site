import { wheelGesture } from "./wheel-gesture";

/** Only gestures crossing the hero/feed boundary belong to the transition. */
const INTENT_PX = 8;

export function transitionFirstScreen(feed: HTMLElement, enabled: () => boolean = () => true): () => void {
  const listeners = new AbortController();
  const options = { passive: false, signal: listeners.signal } as const;
  let direction = 0;
  const gesture = wheelGesture();
  let wheelIntent = 0;

  const feedTop = () => Math.round(feed.getBoundingClientRect().top + window.scrollY);
  const release = () => {
    direction = 0;
    wheelIntent = 0;
  };
  const excluded = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return true;
    if (target.closest('input, textarea, select, [contenteditable], dialog[open], [role="dialog"], [popover]:popover-open')) return true;
    for (let element: Element | null = target; element && element !== document.body; element = element.parentElement) {
      if (element.scrollHeight > element.clientHeight && /auto|scroll/.test(getComputedStyle(element).overflowY)) return true;
    }
    return false;
  };

  /** Whether scrolling this way from here crosses between the first screen and the feed. */
  function crosses(nextDirection: number): boolean {
    if (feed.clientHeight === 0) return false;
    const boundary = feedTop();
    if (nextDirection > 0) return window.scrollY < boundary - 1;
    return window.scrollY > 1 && window.scrollY <= boundary + 1;
  }

  function caught(nextDirection: number): boolean {
    if (!direction && !crosses(nextDirection)) return false;
    if (direction !== nextDirection) {
      direction = nextDirection;
      // Retarget immediately on reversal; no queued transition can push back down.
      window.scrollTo({
        top: direction > 0 ? feedTop() : 0,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    }
    return true;
  }

  window.addEventListener("wheel", (event) => {
    if (!enabled() || event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || excluded(event.target) || event.deltaY === 0) return;
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
    if (gesture.rested(event.timeStamp)) release();
    wheelIntent = Math.sign(wheelIntent) === Math.sign(pixels) ? wheelIntent + pixels : pixels;
    const size = Math.abs(pixels);
    if (direction && gesture.renewed(size, event.timeStamp)) release();
    if (!direction && !crosses(Math.sign(pixels))) return;
    // Held from its first pixel: a browser that is allowed to start scrolling keeps the whole swipe, momentum included.
    event.preventDefault();
    if (direction || Math.abs(wheelIntent) >= INTENT_PX) {
      if (!direction) gesture.begin(size, event.timeStamp);
      caught(Math.sign(pixels));
    }
  }, options);

  let touchStartX = 0;
  let touchStartY = 0;
  let touchLastY = 0;
  let touchOwned = false;
  let touchExcluded = false;
  window.addEventListener("touchstart", (event) => {
    release();
    const touch = event.touches[0];
    touchExcluded = !enabled() || event.touches.length !== 1 || excluded(event.target);
    touchOwned = false;
    touchStartX = touch?.clientX ?? 0;
    touchStartY = touchLastY = touch?.clientY ?? 0;
  }, { passive: true, signal: listeners.signal });
  window.addEventListener("touchmove", (event) => {
    if (event.touches.length !== 1 || touchExcluded || !event.cancelable) return;
    const touch = event.touches[0];
    const moved = touchStartY - touch.clientY;
    const delta = touchLastY - touch.clientY;
    touchLastY = touch.clientY;
    if (!touchOwned && (Math.abs(moved) < INTENT_PX || Math.abs(touch.clientX - touchStartX) > Math.abs(moved))) return;
    if (delta && caught(Math.sign(delta))) touchOwned = true;
    // one drag crosses once: it stays held, resting or not, until the finger lifts
    if (touchOwned) event.preventDefault();
  }, options);
  window.addEventListener("touchend", release, { passive: true, signal: listeners.signal });
  window.addEventListener("touchcancel", release, { passive: true, signal: listeners.signal });

  return () => { release(); listeners.abort(); };
}
