/** Scroll one screen in a fixed time, even on wide displays where native smooth scrolling takes much longer. */
const GLIDE_MS = 220;

export function glide(element: HTMLElement, axis: "left" | "top", signal: AbortSignal) {
  let frame = 0;
  let destination: (() => number) | undefined;
  const place = (at: number) => element.scrollTo({ [axis]: at, behavior: "instant" });

  function stop(): void {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
    destination = undefined;
    element.style.scrollSnapType = "";
  }

  // Land before the next gesture chooses its direction, even if it starts over the other screen.
  // The viewport may have changed size since the slide began.
  function finish(): void {
    if (!destination) return;
    place(destination());
    stop();
  }

  signal.addEventListener("abort", stop);
  window.addEventListener("touchstart", finish, { capture: true, passive: true, signal });

  function moveTo(target: () => number, instant = false): void {
    const from = axis === "left" ? element.scrollLeft : element.scrollTop;
    const to = target();
    if (from === to || instant || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      stop();
      place(to);
      return;
    }

    // Each frame would snap straight to the nearest screen. Restore snapping once we land.
    cancelAnimationFrame(frame);
    destination = target;
    element.style.scrollSnapType = "none";
    const start = performance.now();
    function move(now: number): void {
      const t = Math.min(1, Math.max(0, now - start) / GLIDE_MS);
      if (t < 1) {
        place(to + (from - to) * (1 - t) ** 3);
        frame = requestAnimationFrame(move);
      } else finish();
    }
    frame = requestAnimationFrame(move);
  }

  // A resize can move a resting screen. An active slide already remeasures its destination on arrival.
  function align(at: number): void {
    if (!frame) place(at);
  }

  return { moveTo, align };
}
