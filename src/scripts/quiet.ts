/**
 * Left alone for a moment, a page is only itself and the scenery: its ways out, its controls and the mouse pointer fade,
 * and come back as soon as the mouse moves. A finger can't hover, so there they stay, except while Ku plays a piece.
 */
const QUIET_AFTER = 3000;
/** how long after a tap the controls wait, so that the finger that brings them back doesn't press one */
const TAP_MS = 300;
/** What fades, as globals.css has it. */
const CONTROLS =
  ".screen-link, .screen-return, .screen-up, .screen-down, .home-activity-link, .newsletter-toggle, .feed-back-top, .site-controls";
const PLAYER = ".music-timeline, .music-transport";
const OPEN = "dialog[open], [popover]:popover-open, [data-story-open]";

const root = document.documentElement;
const hovers = matchMedia("(hover: hover) and (pointer: fine)");
let timer = 0;
let tap = 0;

/** Whether Ku is playing a piece on the page being looked at. */
function isConcert(): boolean {
  const audio = document.querySelector<HTMLAudioElement>("audio[data-stats-media]");
  return root.dataset.screen === "music" && !!audio && !audio.paused && !!document.querySelector(".score-player");
}

function isInUse(): boolean {
  const has = (controls: string, state: string) =>
    !!document.querySelector(`:is(${controls})${state}, :is(${controls}) ${state}`);
  if (has(`${CONTROLS}, ${PLAYER}`, ":focus-visible") || document.querySelector(OPEN)) return true;
  // pressing play leaves the mouse on the button, and isn't a wish to keep looking at it
  return has(CONTROLS, ":hover") || (!isConcert() && has(PLAYER, ":hover"));
}

function rest(): void {
  if (!hovers.matches && !isConcert()) return;
  if (isInUse()) wake();
  else root.dataset.quiet = "";
}

function wake(): void {
  root.removeAttribute("data-quiet");
  window.clearTimeout(timer);
  timer = window.setTimeout(rest, QUIET_AFTER);
}

function onPointer({ pointerType }: PointerEvent): void {
  window.clearTimeout(tap);
  if (pointerType === "mouse") {
    wake();
    return;
  }
  tap = window.setTimeout(wake, TAP_MS);
}

if (!location.hostname.startsWith("post.")) {
  for (const sign of ["pointermove", "pointerdown"] as const)
    window.addEventListener(sign, onPointer, { passive: true });
  for (const sign of ["keydown", "focusin"] as const) window.addEventListener(sign, wake);
  // somewhere new, its ways on are worth seeing
  for (const sign of ["astro:page-load", "screens:change", "score:show"]) document.addEventListener(sign, wake);
  for (const sign of ["play", "pause"]) document.addEventListener(sign, wake, { capture: true });
  wake();
}
