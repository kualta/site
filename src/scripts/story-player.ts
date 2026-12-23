import type Hls from "hls.js";
import { createPreviewStream } from "./activity-video-stream";
import { markSeen, type StoryAuthor, storyTime, storyWhen, type ViewerStory } from "./story-state";

/** A story's photo or video, loaded to be shown now or next. */
interface Loaded {
  story: ViewerStory;
  element: HTMLImageElement | HTMLVideoElement;
  hls?: Hls;
  /** a photo counts down only once it has loaded */
  ready: boolean;
  /** let go of; a stream still being set up for it stops there */
  dropped: boolean;
}

/** What the page around a player does with it. */
interface Surroundings {
  /** the story is over, or its right side was tapped */
  next(): void;
  /** its left third was tapped */
  previous(): void;
  /** a press let go of this far from where it began; true when that was a drag, and so not a tap */
  dragged(x: number, y: number): boolean;
  signal: AbortSignal;
}

/** Why a story stands still without having been paused: it plays on by itself once none of these is left. */
type Hold = "pressed" | "hidden" | "moving" | "covered";

export type StoryPlayer = ReturnType<typeof createStoryPlayer>;

/** How long a photo stays up, as on Instagram. */
const PHOTO_MS = 5000;
/** A press held this long pauses rather than taps. */
const HOLD_MS = 200;

/** Sound is asked for once a page; after that the viewer keeps what the viewer or the browser settled on. */
let muted: boolean | undefined;

/**
 * Plays one story at a time in a StoryFrame, the way Instagram does: a bar per story of its day along the top, photos
 * for five seconds and videos for their length, tapping the right side for the next and the left third for the one
 * before, and holding to pause. Which story comes next, and how it comes in, is up to what's around it.
 */
export function createStoryPlayer(frame: HTMLElement, hooks: Surroundings) {
  const { signal } = hooks;
  const find = <T extends HTMLElement>(name: string) => frame.querySelector<T>(`[data-story-${name}]`)!;
  const media = find("media");
  const bars = find("bars");
  const time = find<HTMLTimeElement>("time");
  const link = find<HTMLAnchorElement>("link");
  const authorImage = find<HTMLImageElement>("author-avatar");
  const authorName = find("name");
  const pauseButton = find("pause");
  const muteButton = find("mute");

  let index = 0;
  let paused = false;
  const holds = new Set<Hold>();
  let elapsed = 0;
  /** the story up has run its length and has asked for the next */
  let over = false;
  let last = 0;
  let frameRequest = 0;
  let showing: Loaded | undefined;
  /** the story up and the ones either side, loaded so a step plays at once; or, stopped, one a ring was pointed at */
  const loaded = new Map<string, Loaded>();

  const playing = () => !paused && !holds.size;

  function showSound(): void {
    frame.dataset.muted = String(muted === true);
    muteButton.setAttribute("aria-label", muted ? "Unmute" : "Mute");
  }

  function showPaused(): void {
    frame.dataset.paused = String(paused);
    pauseButton.setAttribute("aria-label", paused ? "Play" : "Pause");
  }

  function finish(): void {
    if (over) return;
    over = true;
    hooks.next();
  }

  /** Each bar fills while its story is up; the ones before it stay full. */
  function progress(share: number): void {
    for (const [position, bar] of [...bars.children].entries())
      (bar as HTMLElement).style.setProperty(
        "--progress",
        String(position < index ? 1 : position === index ? Math.min(1, Math.max(0, share)) : 0),
      );
  }

  /** Stops a loaded story and lets go of its stream. */
  function drop(entry: Loaded): void {
    entry.dropped = true;
    entry.hls?.destroy();
    if (entry.element instanceof HTMLVideoElement) {
      entry.element.pause();
      entry.element.removeAttribute("src");
      entry.element.load();
    }
  }

  /** Lets go of every story loaded, the one up among them. */
  function release(): void {
    for (const entry of loaded.values()) drop(entry);
    loaded.clear();
    showing = undefined;
    media.replaceChildren();
  }

  /**
   * A story's photo or video, from what's loaded or loaded now. A video's stream starts filling at once, silent, so it
   * plays without a wait when it comes up.
   */
  function load(story: ViewerStory): Loaded {
    const known = loaded.get(story.rkey);
    if (known) return known;
    let entry: Loaded;
    if (story.kind === "photo") {
      const image = new Image();
      image.alt = story.alt;
      image.decoding = "async";
      const photo: Loaded = { story, element: image, ready: false, dropped: false };
      image.addEventListener("load", () => (photo.ready = true), { once: true });
      // a photo that won't load moves on after its time, like one that did
      image.addEventListener("error", () => (photo.ready = true), { once: true });
      image.src = story.src;
      if (image.complete) photo.ready = true;
      entry = photo;
    } else {
      const video = document.createElement("video");
      video.playsInline = true;
      video.preload = "auto";
      video.muted = true;
      if (story.thumbnail) video.poster = story.thumbnail;
      video.setAttribute("aria-label", story.alt || "Story video");
      // the site's stats count how much of it was watched
      video.dataset.statsMedia = `story:${story.rkey}`;
      const clip: Loaded = { story, element: video, ready: true, dropped: false };
      video.addEventListener("ended", () => clip === showing && finish(), { signal });
      void stream(video, clip);
      entry = clip;
    }
    loaded.set(story.rkey, entry);
    return entry;
  }

  /** Attaches a video's stream; one that's up by the time it's ready starts playing. */
  async function stream(video: HTMLVideoElement, entry: Loaded): Promise<void> {
    const { default: HlsPlayer } = await import("hls.js");
    if (entry.dropped) return;
    if (HlsPlayer.isSupported()) {
      const hls = createPreviewStream(HlsPlayer, { capToPlayer: false, buffer: 8 });
      hls.on(HlsPlayer.Events.ERROR, (_event, data) => {
        if (data.fatal && entry === showing) finish();
      });
      hls.loadSource(entry.story.src);
      hls.attachMedia(video);
      entry.hls = hls;
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) video.src = entry.story.src;
    if (entry === showing && playing()) playVideo(video);
  }

  /** Lets go of every loaded story but these. */
  function keepOnly(rkeys: Set<string>): void {
    for (const [rkey, entry] of loaded)
      if (!rkeys.has(rkey)) {
        drop(entry);
        loaded.delete(rkey);
      }
  }

  function playVideo(video: HTMLVideoElement): void {
    video.muted = muted ?? false;
    void video.play().catch((error: unknown) => {
      // a play cut short by the stream attaching isn't the browser refusing sound
      if (video.muted || (error as Error | undefined)?.name !== "NotAllowedError") return;
      // without a gesture yet, the browser only lets it run silent
      muted = true;
      showSound();
      video.muted = true;
      return video.play().catch(() => {});
    });
  }

  /** Plays or stops what's up, after a pause or a hold came or went. */
  function follow(): void {
    // played again once it's over, a photo starts over, as a video does by itself
    if (over && playing()) {
      over = false;
      elapsed = 0;
    }
    if (!(showing?.element instanceof HTMLVideoElement)) return;
    if (!playing()) showing.element.pause();
    else if (showing.hls || showing.element.src) playVideo(showing.element);
  }

  function setPaused(value: boolean): void {
    paused = value;
    showPaused();
    follow();
  }

  function hold(reason: Hold, on: boolean): void {
    if (holds.has(reason) === on) return;
    if (on) holds.add(reason);
    else holds.delete(reason);
    follow();
  }

  function tick(now: number): void {
    const step = last ? now - last : 0;
    last = now;
    let share = 0;
    let loading = !showing?.ready;
    if (showing?.element instanceof HTMLVideoElement) {
      const { currentTime, duration, readyState } = showing.element;
      share = Number.isFinite(duration) && duration > 0 ? currentTime / duration : 0;
      loading = readyState < 3;
    } else if (showing) {
      if (showing.ready && playing()) elapsed += step;
      share = elapsed / PHOTO_MS;
    }
    progress(share);
    // the line along the bottom runs while the story up is still coming: a photo not loaded, a video without enough
    // buffered to play on
    if (frame.dataset.loading !== String(loading)) frame.dataset.loading = String(loading);
    frameRequest = requestAnimationFrame(tick);
    if (showing?.story.kind === "photo" && elapsed >= PHOTO_MS) finish();
  }

  /** Puts up one story of a day, and loads the ones it may be left for. */
  function show(day: ViewerStory[], position: number, beside: (ViewerStory | undefined)[]): void {
    if (bars.children.length !== day.length)
      bars.replaceChildren(
        ...day.map(() => {
          const bar = document.createElement("span");
          bar.className = "story-bar";
          return bar;
        }),
      );
    index = position;
    elapsed = 0;
    over = false;
    const story = day[position];
    markSeen(story.rkey);
    // how long ago, as Instagram shows it; the exact time, on the clock it was posted with, on hover
    time.dateTime = story.date;
    time.textContent = storyWhen(story.date);
    time.title = storyTime(story.date);
    link.href = story.url;
    // A story shaped like the frame fills it, cropping its sides as Instagram does: a 9:16 story is about 22% wider than
    // a 19.5:9 phone screen. Any other shape, a square or 4:5 photo, shows whole.
    const frameRatio = frame.clientWidth / frame.clientHeight || 9 / 16;
    media.dataset.fit = Math.abs(story.width / story.height - frameRatio) / frameRatio < 0.3 ? "cover" : "contain";
    const entry = load(story);
    // the story left behind stops and goes back to its start, in case it's shown again; shown again now, it starts over
    const left = showing;
    if (left?.element instanceof HTMLVideoElement) {
      if (left !== entry) left.element.pause();
      left.element.currentTime = 0;
    }
    showing = entry;
    media.replaceChildren(entry.element);
    showSound();
    follow();
    const near = beside.filter((each) => each !== undefined);
    for (const each of near) load(each);
    // anything further away is let go
    keepOnly(new Set([story, ...near].map((each) => each.rkey)));
    if (frameRequest) return;
    last = 0;
    frameRequest = requestAnimationFrame(tick);
  }

  /** Loads a story that may be shown soon, and only that one, while nothing is up. */
  function preload(story: ViewerStory): void {
    if (showing) return;
    keepOnly(new Set([story.rkey]));
    load(story);
  }

  function setAuthor(author: StoryAuthor): void {
    authorName.textContent = author.name;
    authorImage.hidden = !author.avatar;
    if (author.avatar) authorImage.src = author.avatar;
  }

  /** Takes the story down and lets go of everything loaded. */
  function stop(): void {
    cancelAnimationFrame(frameRequest);
    frameRequest = 0;
    release();
  }

  let press: { x: number; y: number; timer: number } | undefined;
  function letGo(): void {
    clearTimeout(press?.timer);
    press = undefined;
    hold("pressed", false);
  }
  frame.addEventListener(
    "pointerdown",
    (event) => {
      if ((event.target as Element).closest("button, a") || event.button !== 0) return;
      const timer = window.setTimeout(() => hold("pressed", true), HOLD_MS);
      press = { x: event.clientX, y: event.clientY, timer };
    },
    { signal },
  );
  frame.addEventListener(
    "pointerup",
    (event) => {
      if (!press) return;
      const { x, y } = press;
      const held = holds.has("pressed");
      letGo();
      if (hooks.dragged(event.clientX - x, event.clientY - y) || held) return;
      const bounds = frame.getBoundingClientRect();
      if (x - bounds.left < bounds.width / 3) hooks.previous();
      else hooks.next();
    },
    { signal },
  );
  frame.addEventListener("pointercancel", letGo, { signal });
  // a press let go of beside the frame ends there too
  window.addEventListener("pointerup", letGo, { signal });
  // a long press on a phone would otherwise open the image menu
  frame.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });

  function toggleMuted(): void {
    muted = !muted;
    showSound();
    if (showing?.element instanceof HTMLVideoElement) showing.element.muted = muted;
  }
  const togglePaused = () => setPaused(!paused);
  pauseButton.addEventListener("click", togglePaused, { signal });
  muteButton.addEventListener("click", toggleMuted, { signal });
  // leaving the tab or window stops the story; coming back plays on
  const away = () => hold("hidden", document.hidden);
  document.addEventListener("visibilitychange", away, { signal });
  away();

  return { show, stop, preload, setAuthor, setPaused, togglePaused, toggleMuted, hold };
}
