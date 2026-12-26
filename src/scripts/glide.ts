/** Scroll one screen in a fixed time, even on wide displays where native smooth scrolling takes much longer. */
const GLIDE_MS = 220;

export function glide(element: HTMLElement, axis: "left" | "top", signal: AbortSignal) {
  let frame = 0;

  function stop(): void {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
    element.style.scrollSnapType = "";
  }

  signal.addEventListener("abort", stop);
  element.addEventListener("touchstart", stop, { passive: true, signal });

  return (to: number, instant = false): void => {
    const from = axis === "left" ? element.scrollLeft : element.scrollTop;
    const place = (at: number) => element.scrollTo({ [axis]: at, behavior: "instant" });
    if (from === to || instant || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      stop();
      place(to);
      return;
    }

    // Each frame would snap straight to the nearest screen. Restore snapping once we land or a finger takes over.
    cancelAnimationFrame(frame);
    element.style.scrollSnapType = "none";
    const start = performance.now();
    function move(now: number): void {
      const t = Math.min(1, Math.max(0, now - start) / GLIDE_MS);
      place(to + (from - to) * (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(move);
      else stop();
    }
    frame = requestAnimationFrame(move);
  };
}
