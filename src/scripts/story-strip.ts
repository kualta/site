import { type Story, storyDays } from "@/lib/videos";
import { isForPage, wayOf } from "./keys";
import { createStoryPlayer } from "./story-player";
import type { StoryAuthor } from "./story-state";

/** how many stories show on each side of the one in the middle */
const BESIDE = 2;
/** a scroll this long without moving has come to rest, for browsers that don't say so */
const REST_MS = 150;
/** a press that moved this far was a swipe */
const DRAG_PX = 10;

/**
 * The stories side by side, the one in the middle playing as in the viewer and two smaller to each side. The browser
 * scrolls and snaps the strip; each story only learns how far from the middle it is (--d), and stories.css places it
 * from that. The player rides along with its story, still, and once the strip rests plays the one then in the middle.
 */
export function mountStoryStrip(strip: HTMLElement, author: StoryAuthor): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const slides = [...strip.querySelectorAll<HTMLAnchorElement>("[data-story-slide]")];
  const stops = [...strip.querySelectorAll<HTMLElement>(".story-strip-stop")];
  /** where the player sits, over the story it plays */
  const seat = strip.querySelector<HTMLElement>("[data-story-playing]");
  const frame = seat?.querySelector<HTMLElement>("[data-story-frame]");
  const stories: Story[] = JSON.parse(strip.querySelector("[data-recent-stories]")?.textContent || "[]");
  if (!seat || !frame || !stories.length) return () => {};
  const days = storyDays(stories).map((day) => day.stories);
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const pageIndex = history.state?.index;

  // Back may have already moved to another entry while the outgoing strip is still playing.
  function address(path: string): void {
    if (history.state?.index === pageIndex && location.pathname !== path) history.replaceState(history.state, "", path);
  }

  let middle = Math.max(0, slides.findIndex((slide) => slide.style.getPropertyValue("--d").trim() === "0"));
  let playing = -1;
  /** where a glide that was asked for is going, so that another press goes on from there */
  let heading: number | undefined;
  let width = 0;
  let rest = 0;

  const player = createStoryPlayer(frame, {
    next() {
      // the last one stays up, to be played again
      if (playing === slides.length - 1) player.setPaused(true);
      else go(playing + 1);
    },
    previous() {
      // the first one starts over
      if (playing === 0) play(0);
      else go(playing - 1);
    },
    dragged: (x, y) => Math.hypot(x, y) > DRAG_PX,
    signal,
  });
  player.setAuthor(author);
  // it starts by itself, unless motion is unwelcome
  player.setPaused(still.matches);

  // measured across all of them, since offsets come in whole pixels
  const pitch = () => (stops.length > 1 ? stops[stops.length - 1].offsetLeft / (stops.length - 1) : 1);

  function place(): void {
    const at = strip.scrollLeft / pitch();
    middle = Math.min(slides.length - 1, Math.max(0, Math.round(at)));
    const stand = (element: HTMLElement, index: number) => {
      element.style.setProperty("--d", (index - at).toFixed(4));
      element.style.zIndex = String(slides.length - Math.abs(index - middle));
    };
    for (const [index, slide] of slides.entries()) {
      stand(slide, index);
      // the one playing is reached through its player, which lies over it
      slide.inert = index === playing || Math.abs(index - middle) > BESIDE;
    }
    stand(seat!, playing);
  }

  function play(index: number): void {
    const story = stories[index];
    const day = days.find((each) => each.includes(story))!;
    // moving on from a story paused, or from the end, plays the next
    if (index !== playing && playing >= 0 && !still.matches) player.setPaused(false);
    playing = index;
    seat!.hidden = false;
    player.show(day, day.indexOf(story), [stories[index + 1], stories[index - 1]]);
  }

  /** Plays the story in the middle, now that the strip has come to rest there. */
  function settle(): void {
    if (!strip.clientWidth || Math.abs(strip.scrollLeft / pitch() - middle) > 0.05) return;
    clearTimeout(rest);
    heading = undefined;
    if (middle !== playing) {
      play(middle);
      place();
    }
    address(slides[middle].pathname);
    player.hold("moving", false);
  }

  function move(): void {
    player.hold("moving", true);
    clearTimeout(rest);
    rest = window.setTimeout(settle, REST_MS);
  }

  function go(index: number, behavior: ScrollBehavior = "smooth"): void {
    if (!slides[index]) return;
    // a story at the side that had the focus gives it to the one playing, or it would leave with it
    if (slides.includes(document.activeElement as HTMLAnchorElement)) seat!.focus({ preventScroll: true });
    heading = index;
    move();
    strip.scrollTo({ left: index * pitch(), behavior: still.matches ? "instant" : behavior });
  }

  /** Nothing plays behind the calendar, where the strip has no width, or behind the map or anything else opened over it. */
  function cover(): void {
    player.hold("covered", !strip.clientWidth || !!document.querySelector("dialog[open], #touch-map:popover-open"));
  }

  // The stops move as the window is resized, and the story in the middle stays there.
  const resized = new ResizeObserver(() => {
    cover();
    if (strip.clientWidth === width) return;
    width = strip.clientWidth;
    // The calendar hides the strip. Its viewer will return here when it closes.
    if (!width) return address("/stories");
    go(middle, "instant");
    place();
    settle();
  });
  resized.observe(strip);

  strip.addEventListener(
    "scroll",
    () => {
      place();
      move();
    },
    { passive: true, signal },
  );
  strip.addEventListener("scrollend", settle, { passive: true, signal });
  for (const type of ["wheel", "touchstart"])
    strip.addEventListener(type, () => (heading = undefined), { passive: true, signal });

  for (const [index, slide] of slides.entries())
    slide.addEventListener(
      "click",
      (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        go(index);
      },
      { signal },
    );

  window.addEventListener(
    "keydown",
    (event) => {
      if (!strip.clientWidth || !isForPage(event)) return;
      const onControl = event.target instanceof Element && event.target.closest("a, button");
      if (event.key === " " && !onControl) {
        event.preventDefault();
        if (!event.repeat) player.togglePaused();
        return;
      }
      const way = wayOf(event);
      if (way !== "left" && way !== "right") return;
      const next = (heading ?? middle) + (way === "left" ? -1 : 1);
      // past either end the key is the map's
      if (!slides[next]) return;
      event.preventDefault();
      go(next);
    },
    { signal },
  );

  const covers = new MutationObserver(cover);
  covers.observe(document.body, { subtree: true, attributeFilter: ["open"] });
  document.getElementById("touch-map")?.addEventListener("toggle", cover, { signal });

  return () => {
    clearTimeout(rest);
    covers.disconnect();
    resized.disconnect();
    player.stop();
    listeners.abort();
  };
}
