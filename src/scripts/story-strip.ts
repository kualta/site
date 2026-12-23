import { type Story, storyDays } from "@/lib/videos";
import { isForPage, wayOf } from "./keys";
import { openStories, type StoryAuthor, warmWhenNear } from "./stories-viewer";

/** how many stories show on each side of the one in the middle */
const BESIDE = 2;

/**
 * The stories side by side, the one in the middle large and two smaller to each side, as they wait beside the viewer.
 * The browser scrolls and snaps the strip; each story only learns how far from the middle it is (--d), and stories.css
 * places it from that. Pressing the middle one plays it, and one at the side comes to the middle.
 */
export function mountStoryStrip(strip: HTMLElement, author: StoryAuthor): () => void {
  const listeners = new AbortController();
  const { signal } = listeners;
  const slides = [...strip.querySelectorAll<HTMLAnchorElement>("[data-story-slide]")];
  const stops = [...strip.querySelectorAll<HTMLElement>(".story-strip-stop")];
  const stories: Story[] = JSON.parse(strip.querySelector("[data-recent-stories]")?.textContent || "[]");
  const days = storyDays(stories).map((day) => day.stories);

  let middle = Math.max(0, slides.findIndex((slide) => slide.style.getPropertyValue("--d").trim() === "0"));
  /** where a glide that was asked for is going, so that another press goes on from there */
  let heading: number | undefined;
  let width = 0;

  // measured across all of them, since offsets come in whole pixels
  const pitch = () => (stops.length > 1 ? stops[stops.length - 1].offsetLeft / (stops.length - 1) : 1);

  function place(): void {
    const at = strip.scrollLeft / pitch();
    middle = Math.min(slides.length - 1, Math.max(0, Math.round(at)));
    for (const [index, slide] of slides.entries()) {
      const away = index - at;
      slide.style.setProperty("--d", away.toFixed(4));
      slide.style.zIndex = String(slides.length - Math.abs(index - middle));
      slide.inert = Math.abs(index - middle) > BESIDE;
    }
  }

  function go(index: number, behavior: ScrollBehavior = "smooth"): void {
    if (!slides[index]) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    heading = index;
    strip.scrollTo({ left: index * pitch(), behavior: still ? "instant" : behavior });
  }

  function play(index: number): void {
    const story = stories[index];
    const day = days.findIndex((group) => group.includes(story));
    openStories(days, day, slides[index], author, story);
  }

  // the stops move as the window is resized, and the story in the middle stays there
  const resized = new ResizeObserver(() => {
    if (!strip.clientWidth || strip.clientWidth === width) return;
    width = strip.clientWidth;
    go(middle, "instant");
    place();
  });
  resized.observe(strip);

  strip.addEventListener("scroll", place, { passive: true, signal });
  for (const type of ["scrollend", "wheel", "touchstart"])
    strip.addEventListener(type, () => (heading = undefined), { passive: true, signal });

  for (const [index, slide] of slides.entries()) {
    slide.addEventListener(
      "click",
      (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (index === middle) play(index);
        else go(index);
      },
      { signal },
    );
    warmWhenNear(slide, signal, () => stories[index]);
  }

  window.addEventListener(
    "keydown",
    (event) => {
      const way = wayOf(event);
      if ((way !== "left" && way !== "right") || !strip.clientWidth || !isForPage(event)) return;
      // the viewer has its own use for these while it is open
      if (document.documentElement.dataset.storyOpen !== undefined) return;
      event.preventDefault();
      const next = (heading ?? middle) + (way === "left" ? -1 : 1);
      // a story that had the focus hands it on, or it would leave with it
      if (slides.includes(document.activeElement as HTMLAnchorElement) && slides[next]) {
        slides[next].inert = false;
        slides[next].focus({ preventScroll: true });
      }
      go(next);
    },
    { signal },
  );

  return () => {
    resized.disconnect();
    listeners.abort();
  };
}
