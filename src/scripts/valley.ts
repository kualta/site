import { runScene } from "@flow-industries/ui/webgl";
import type { Hearing } from "@/scene/ku";
import { type Notes, readNotes, type Score } from "@/scene/piano";
import { createValley, type Stage } from "@/scene/scene";
import { hushOf } from "@/scene/views";
import { roomAt } from "@/lib/site-map";
import { lookNow, offerLooks } from "./look-trial";

/**
 * The valley behind every page. It is one canvas that outlives them all: a trip on the map only tells it the new
 * address, and its camera and Ku go there on their own.
 */
const LOST = "/404";
const CONTROLS =
  "a, button, input, textarea, select, label, summary, video, audio, img, iframe, [role], [contenteditable]";

const root = document.documentElement;
/** The scores Ku can play, by the slug of their record. */
let scores: Map<string, Score> | undefined;
async function learn(): Promise<void> {
  const { default: parts } = await import("@/data/notes.json");
  scores ??= new Map(Object.entries(parts as Record<string, Notes>).map(([slug, notes]) => [slug, readNotes(notes)]));
}
/** The record on the player, which outlives every page as the canvas does. */
function hear(): Hearing | undefined {
  const audio = document.querySelector<HTMLAudioElement>("audio[data-stats-media]");
  const score = scores?.get(audio?.dataset.statsMedia?.replace("track:", "") ?? "");
  if (audio && score) return { score, seconds: audio.currentTime, isPlaying: !audio.paused && !audio.ended };
}
const pathNow = (): string => (document.body.dataset.lost === undefined ? location.pathname : LOST);

function start(valley: HTMLElement, canvas: HTMLCanvasElement): void {
  const stage: Stage = {
    path: pathNow(),
    isSheet: false,
    isHushed: false,
    isWinter: new Date().getMonth() >= 10,
    pokes: 0,
    pokedFrom: 0,
    pull: 0,
    hear,
  };
  const running = runScene(canvas, createValley(stage), lookNow(), placeButton);
  if (!running) return;
  offerLooks(running.setLook);
  let changes = 0;
  // under reduced motion a frame is drawn only when something has changed
  const redraw = () => running.setPlace(++changes);

  function follow(): void {
    stage.path = pathNow();
    stage.isSheet = root.hasAttribute("data-sheet");
    const hush = hushOf(stage.path);
    stage.isHushed = hush === "deep";
    valley.dataset.hush = hush;
    if (roomAt(stage.path)?.name === "music")
      void learn().catch((error) => console.warn("Ku forgot the notes:", error));
    redraw();
  }

  /** A knock from where the pointer is, or from nowhere in particular when a key gave it. */
  function poke(x?: number): void {
    const { outline } = stage;
    const box = canvas.getBoundingClientRect();
    stage.pokedFrom =
      x && outline ? (((x - box.left) / box.width - outline.head) * 2) / (outline.right - outline.left) : 0;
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

  /** The button that stands in for it on a keyboard is where Ku is. */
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
    else if (!event.defaultPrevented && isOnKu(event.clientX, event.clientY) && isOpen(event.target))
      poke(event.clientX);
  });
  window.addEventListener(
    "pointermove",
    ({ clientX, clientY, target, pointerType }) => {
      if (pointerType === "mouse") root.toggleAttribute("data-over-ku", isOnKu(clientX, clientY) && isOpen(target));
    },
    { passive: true },
  );
  // Ku looks the way the page is being pulled
  const pull = ({ deltaY }: WheelEvent) => {
    stage.pull = Math.sign(deltaY);
  };
  window.addEventListener("wheel", pull, { passive: true });
  document.addEventListener("valley:view", follow);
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
