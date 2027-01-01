import { runScene } from "@flow-industries/ui/webgl";
import { createValley, type Stage } from "@/scene/scene";
import { hushOf } from "@/scene/views";

/**
 * The valley behind every page. It is one canvas that outlives them all: a trip on the map only tells it the new
 * address, and its camera and Ku go there on their own.
 */
const LOST = "/404";
const CONTROLS =
  "a, button, input, textarea, select, label, summary, video, audio, img, iframe, [role], [contenteditable]";

const root = document.documentElement;
const pathNow = (): string => (document.body.dataset.lost === undefined ? location.pathname : LOST);

function start(valley: HTMLElement, canvas: HTMLCanvasElement): void {
  const stage: Stage = {
    path: pathNow(),
    isHushed: false,
    isWinter: new Date().getMonth() >= 10,
    pokes: 0,
    pull: 0,
  };
  const running = runScene(canvas, createValley(stage), "pixel", placeButton);
  if (!running) return;
  let changes = 0;
  // under reduced motion a frame is drawn only when something has changed
  const redraw = () => running.setPlace(++changes);

  function follow(): void {
    stage.path = pathNow();
    const hush = hushOf(stage.path);
    stage.isHushed = hush === "deep";
    valley.dataset.hush = hush;
    redraw();
  }

  function poke(): void {
    stage.pokes++;
    redraw();
  }

  function isOnKu(x: number, y: number): boolean {
    const { outline } = stage;
    if (!outline || stage.isHushed) return false;
    const box = canvas.getBoundingClientRect();
    const [across, down] = [(x - box.left) / box.width, (y - box.top) / box.height];
    return across > outline.left && across < outline.right && down > outline.top && down < outline.bottom;
  }

  /** Whether the scenery shows at this spot, with no control or card of the page over it. */
  function isOpen(target: EventTarget | null): boolean {
    if (!(target instanceof Element) || target.closest(CONTROLS)) return false;
    for (let at: Element | null = target; at && at !== document.body; at = at.parentElement)
      if (!/, 0\)$|^transparent$/.test(getComputedStyle(at).backgroundColor)) return false;
    return true;
  }

  /** The button that stands in for her on a keyboard is where she is. */
  function placeButton(): void {
    const button = document.querySelector<HTMLElement>(".ku-button");
    if (!button || document.activeElement !== button || !stage.outline) return;
    const { left, right, top, bottom } = stage.outline;
    const box = canvas.getBoundingClientRect();
    button.style.left = `${box.left + left * box.width}px`;
    button.style.top = `${box.top + top * box.height}px`;
    button.style.width = `${(right - left) * box.width}px`;
    button.style.height = `${(bottom - top) * box.height}px`;
  }

  document.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest(".ku-button")) poke();
    else if (!event.defaultPrevented && isOnKu(event.clientX, event.clientY) && isOpen(event.target)) poke();
  });
  window.addEventListener(
    "pointermove",
    ({ clientX, clientY, target, pointerType }) => {
      if (pointerType === "mouse") root.toggleAttribute("data-over-ku", isOnKu(clientX, clientY) && isOpen(target));
    },
    { passive: true },
  );
  // she looks the way the page is being pulled
  const pull = ({ deltaY }: WheelEvent) => {
    stage.pull = Math.sign(deltaY);
  };
  window.addEventListener("wheel", pull, { passive: true });
  document.addEventListener("map:address", follow);
  document.addEventListener("astro:after-swap", follow);
  canvas.addEventListener("ku", () => {
    valley.dataset.ku = "";
    redraw();
  });
  follow();
}

const valley = document.getElementById("valley");
const canvas = valley?.querySelector("canvas");
if (valley && canvas) start(valley, canvas);
