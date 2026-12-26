import { storyPath } from "@/lib/videos";
import { createStoryPlayer } from "./story-player";
import { firstToShow, type StoryAuthor, type ViewerStory } from "./story-state";

/** A drag this far down closes the viewer. */
const SWIPE_CLOSE_PX = 80;

/**
 * As a pointer, focus or touch reaches a ring, fetches the video player and starts loading the story it opens on
 * (`pick`), so it can play the moment the viewer opens.
 */
export function warmWhenNear(ring: HTMLElement, signal?: AbortSignal, pick?: () => ViewerStory | undefined): void {
  for (const event of ["pointerenter", "focus", "touchstart"])
    ring.addEventListener(
      event,
      () => {
        void import("hls.js");
        const story = pick?.();
        if (story) preloading?.(story);
      },
      { once: true, passive: true, signal },
    );
}

type Open = (
  groups: ViewerStory[][],
  group: number,
  opener: HTMLElement | null,
  author: StoryAuthor,
  /** the story to start at, rather than the first of the group not watched yet */
  start?: ViewerStory,
) => void;
let mounted: Open | undefined;
/** Starts loading a story a ring was pointed at, while the viewer is closed. */
let preloading: ((story: ViewerStory) => void) | undefined;

/** Opens the page's story viewer on a group of stories; the groups after it follow on. */
export function openStories(...args: Parameters<Open>): void {
  mounted?.(...args);
}

/** The site's ease-out (--ease-out), for moves that settle. */
const SETTLE = "cubic-bezier(0.23, 1, 0.32, 1)";
/** An ease-in, for leaving. */
const LEAVE = "cubic-bezier(0.4, 0, 1, 1)";

function centre(rect: DOMRect): { x: number; y: number } {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * The page's story viewer, shown the way Instagram shows stories: a bar per story along the top, photos for five
 * seconds and videos for their length, tapping the right side for the next and the left third for the one before,
 * holding to pause, and swiping down to close. A group starts at its first story not watched yet.
 */
export function mountStoryViewer(viewer: HTMLElement): () => void {
  const frame = viewer.querySelector<HTMLElement>("[data-story-frame]");
  const previousPeek = viewer.querySelector<HTMLButtonElement>("[data-story-peek='previous']");
  const nextPeek = viewer.querySelector<HTMLButtonElement>("[data-story-peek='next']");
  if (!frame) return () => {};
  viewer.tabIndex = -1;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let groups: ViewerStory[][] = [];
  let group = -1;
  let index = 0;
  let opener: HTMLElement | null = null;
  let returnTo = "";
  let returning = false;
  /** the animations of a close under way */
  let closing: Animation[] = [];

  const player = createStoryPlayer(frame, {
    next,
    previous,
    dragged(_x, y) {
      if (y > SWIPE_CLOSE_PX) close();
      return y > SWIPE_CLOSE_PX;
    },
    signal: listeners.signal,
  });

  /** The story `offset` stories after the one up (before, when negative), going across days. */
  function nearby(offset: number): ViewerStory | undefined {
    let at = group;
    let position = index + offset;
    while (at >= 0 && at < groups.length) {
      if (position < 0) {
        at--;
        if (at >= 0) position += groups[at].length;
      } else if (position >= groups[at].length) {
        position -= groups[at].length;
        at++;
      } else return groups[at][position];
    }
    return undefined;
  }

  /** The small picture a neighbour shows. */
  function picture(story: ViewerStory | undefined): string | undefined {
    return story?.thumbnail ?? (story?.kind === "photo" ? story.src : undefined);
  }

  /** A neighbour waits beside the story, small and dim, as on Instagram's desktop viewer. */
  function showPeek(peek: HTMLButtonElement | null, story: ViewerStory | undefined): void {
    if (!peek) return;
    // A new image each time: one whose source changes keeps showing its old picture until the new one has loaded, so a
    // neighbour sliding in would show the story it replaces and then change.
    const src = picture(story);
    if (src) {
      const image = new Image();
      image.alt = "";
      image.decoding = "sync";
      image.src = src;
      peek.replaceChildren(image);
    } else peek.replaceChildren();
    // one still waiting for an earlier picture shows this one instead
    peek.style.opacity = "";
    if (story) delete peek.dataset.empty;
    else peek.dataset.empty = "";
  }

  /**
   * Steps like a carousel: the story now up grows out of the side it waited on, the one left behind shrinks into the
   * other side, and a new neighbour comes in from beyond. With no neighbours on screen, as on a phone, it slides in.
   */
  function slide(direction: 1 | -1, before: { frame: DOMRect; from?: DOMRect }): void {
    /** Moves `element` from where `rect` was drawn to where it stands, growing or shrinking on the way. */
    function travel(element: HTMLElement, rect: DOMRect, opacity = 1): void {
      const now = element.getBoundingClientRect();
      const offset = centre(rect).x - centre(now).x;
      element.animate(
        [
          { transform: `translateX(${offset}px) scale(${rect.width / now.width})`, opacity },
          { transform: "none", opacity: 1 },
        ],
        { duration: 320, easing: SETTLE },
      );
    }
    /** Fades `element` in from a little way off to the side it came from. */
    function arrive(element: HTMLElement, percent: number, duration: number): void {
      element.animate(
        [
          { transform: `translateX(${direction * percent}%)`, opacity: 0 },
          { transform: "none", opacity: 1 },
        ],
        { duration, easing: SETTLE },
      );
    }
    const shown = (peek: HTMLElement | null): peek is HTMLElement =>
      !!peek?.offsetWidth && peek.dataset.empty === undefined;

    frame!.style.transformOrigin = "50% 50%";
    if (before.from?.width) travel(frame!, before.from, 0.6);
    else arrive(frame!, 25, 260);
    const behind = direction > 0 ? previousPeek : nextPeek;
    const ahead = direction > 0 ? nextPeek : previousPeek;
    if (shown(behind)) travel(behind, before.frame);
    if (shown(ahead)) {
      // the neighbour coming in waits for its picture, so it never fades in empty
      const image = ahead.querySelector("img");
      if (!image || image.complete) arrive(ahead, 30, 320);
      else {
        ahead.style.opacity = "0";
        const reveal = (): void => {
          // a later step has put another picture there; that one comes in on its own
          if (!ahead.contains(image)) return;
          ahead.style.opacity = "";
          arrive(ahead, 30, 320);
        };
        image.addEventListener("load", reveal, { once: true });
        image.addEventListener("error", reveal, { once: true });
      }
    }
  }

  /** Puts up one story; `direction` says whether it was reached going later (1) or earlier (-1), for the slide. */
  function show(groupIndex: number, storyIndex: number, direction: 0 | 1 | -1 = 0): void {
    // where the frame and the neighbour it now shows stood, for the slide to start from
    const before =
      direction && !motion.matches
        ? {
            frame: frame!.getBoundingClientRect(),
            from: (direction > 0 ? nextPeek : previousPeek)?.getBoundingClientRect(),
          }
        : undefined;
    const path = storyPath(groups[groupIndex][storyIndex].rkey);
    // One history entry for the whole viewer, so Back closes it even after autoplay has moved on.
    if (group < 0) {
      returnTo = location.href;
      returning = false;
      history.pushState({ ...history.state, index: (history.state?.index ?? 0) + 1, scrollX: 0, scrollY: 0 }, "", path);
    } else if (location.pathname !== path) history.replaceState(history.state, "", path);
    group = groupIndex;
    index = storyIndex;
    // the stories either side load now, so a step either way plays at once
    const preceding = nearby(-1);
    const following = nearby(1);
    player.show(groups[group], index, [following, preceding]);
    showPeek(previousPeek, preceding);
    showPeek(nextPeek, following);
    // so are the pictures two away, which the neighbours show after the next step
    for (const offset of [-2, 2]) {
      const src = picture(nearby(offset));
      if (src) new Image().src = src;
    }
    if (before && direction) slide(direction, before);
  }

  function next(): void {
    if (group < 0 || closing.length) return;
    if (index + 1 < groups[group].length) show(group, index + 1, 1);
    else if (group + 1 < groups.length) show(group + 1, 0, 1);
    else close();
  }

  function previous(): void {
    if (group < 0 || closing.length) return;
    if (index > 0) show(group, index - 1, -1);
    else if (group > 0) show(group - 1, groups[group - 1].length - 1, -1);
    else show(group, 0);
  }

  function open(
    list: ViewerStory[][],
    groupIndex: number,
    from: HTMLElement | null,
    author: StoryAuthor,
    start?: ViewerStory,
  ): void {
    if (!list[groupIndex]?.length) return;
    if (closing.length) finishClose();
    groups = list;
    group = -1;
    opener = from;
    player.setAuthor(author);
    viewer.hidden = false;
    // the story grows out of the ring that was pressed
    if (from) {
      const ring = from.getBoundingClientRect();
      const box = frame!.getBoundingClientRect();
      frame!.style.transformOrigin = `${ring.left + ring.width / 2 - box.left}px ${
        ring.top + ring.height / 2 - box.top
      }px`;
    }
    document.documentElement.dataset.storyOpen = "";
    player.setPaused(false);
    const first = start ?? firstToShow(groups[groupIndex]);
    show(groupIndex, first ? groups[groupIndex].indexOf(first) : 0);
    viewer.focus();
  }

  /** Takes the viewer down: how a close ends, or all of it when motion is reduced or the page is going. */
  function finishClose(): void {
    for (const animation of closing) animation.cancel();
    closing = [];
    if (group < 0) return;
    player.stop();
    group = -1;
    player.hold("covered", false);
    viewer.hidden = true;
    delete document.documentElement.dataset.storyOpen;
    opener?.focus();
  }

  function close(): void {
    if (group < 0 || closing.length || returning) return;
    returning = true;
    history.back();
  }

  /** Keep Astro from reloading the page that's already open behind the viewer. */
  function onBack(event: Event): void {
    if (group < 0 || closing.length) return;
    const returningHere = location.href === returnTo;
    if (returningHere) event.preventDefault();
    if (!returningHere || motion.matches) {
      finishClose();
      return;
    }
    player.hold("covered", true);
    const box = frame!.getBoundingClientRect();
    const ring = opener?.isConnected ? opener.getBoundingClientRect() : undefined;
    const target = ring?.width
      ? `translate(${centre(ring).x - centre(box).x}px, ${centre(ring).y - centre(box).y}px) scale(${
          ring.width / box.width
        })`
      : "scale(0.9)";
    frame!.style.transformOrigin = "50% 50%";
    const timing: KeyframeAnimationOptions = { duration: 240, easing: LEAVE, fill: "forwards" };
    closing = [
      frame!.animate(
        [
          { transform: "none", opacity: 1 },
          { transform: target, opacity: 0 },
        ],
        timing,
      ),
      viewer.animate([{ opacity: 1 }, { opacity: 0 }], timing),
    ];
    // a close cut short by opening again is finished already
    void Promise.all(closing.map((animation) => animation.finished)).then(finishClose, () => {});
  }

  document.addEventListener("stories:back", onBack, options);
  viewer.querySelector("[data-story-previous]")?.addEventListener("click", previous, options);
  viewer.querySelector("[data-story-next]")?.addEventListener("click", next, options);
  // a neighbour steps to its story; focus stays on the viewer, so a key pressed after draws no ring around it
  for (const [peek, step] of [
    [previousPeek, previous],
    [nextPeek, next],
  ] as const)
    peek?.addEventListener(
      "click",
      () => {
        step();
        viewer.focus({ preventScroll: true });
      },
      options,
    );
  viewer.querySelector("[data-story-close]")?.addEventListener("click", close, options);
  // a click on the dark around the story closes it
  viewer.addEventListener("click", (event) => event.target === viewer && close(), options);
  document.addEventListener(
    "keydown",
    (event) => {
      if (group < 0 || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "arrowright") next();
      else if (key === "arrowleft") previous();
      else if (key === "escape") close();
      else if (key === " " || key === "k") player.togglePaused();
      else if (key === "m") player.toggleMuted();
      else return;
      event.preventDefault();
    },
    options,
  );
  mounted = open;
  preloading = player.preload;

  return () => {
    finishClose();
    // a story a ring loaded with the viewer closed goes too
    player.stop();
    listeners.abort();
    if (mounted === open) mounted = undefined;
    if (preloading === player.preload) preloading = undefined;
  };
}
