import { getBlueskyAuthSnapshot, subscribeBlueskyAuth } from "@/lib/bluesky/auth";
import { readStories, storyDays, type StoryDay } from "@/lib/videos";
import { hideSuspense, mountCalendar, showSuspense } from "./stories-calendar";
import { openStories } from "./stories-viewer";
import type { StoryAuthor } from "./story-state";
import { mountStoryStrip } from "./story-strip";

/** History is read a hundred media posts a page; this many reach back years. */
const HISTORY_PAGES = 50;

/**
 * The stories page: everyone sees the last days' stories; signed in as the owner, a button in the corner switches to a
 * calendar of every day with stories, read from Bluesky in the owner's own browser. Signing out takes it away again.
 */
export function mountStoriesPage(root: HTMLElement): () => void {
  const found = root.querySelector<HTMLElement>("[data-stories-calendar]");
  const status = root.querySelector<HTMLElement>("[data-stories-status]");
  const owner = root.dataset.owner;
  if (!found || !owner) return () => {};
  const calendar: HTMLElement = found;
  const author: StoryAuthor = {
    name: root.dataset.authorName || "kualta",
    avatar: root.dataset.authorAvatar || undefined,
  };
  const strip = root.querySelector<HTMLElement>("[data-story-strip]");
  const unmountStrip = strip ? mountStoryStrip(strip, author) : undefined;
  const calendarSwitch = root.querySelector<HTMLButtonElement>("[data-calendar-switch]");
  let days: StoryDay[] = [];
  let loading: AbortController | undefined;
  let unmountCalendar: (() => void) | undefined;
  /** what the page says before the calendar, such as that there are no new stories */
  const resting = status?.textContent?.trim() ?? "";

  function say(text: string): void {
    if (!status) return;
    status.textContent = text;
    status.hidden = !text;
  }

  /** Plays the day at `position`; the days after it follow on. */
  function openDay(position: number, from: HTMLElement): void {
    openStories(
      days.map((day) => day.stories),
      position,
      from,
      author,
    );
  }

  function clear(): void {
    loading?.abort();
    loading = undefined;
    days = [];
    unmountCalendar?.();
    unmountCalendar = undefined;
    noCalendar(resting);
  }

  /** Puts the page back as it was before the calendar, saying why there isn't one. */
  function noCalendar(text: string): void {
    hideSuspense(calendar);
    calendar.hidden = true;
    say(text);
  }

  async function load(): Promise<void> {
    const controller = new AbortController();
    loading = controller;
    say("");
    // shown first, so the placeholders and then the calendar can measure how many squares fit a row
    calendar.hidden = false;
    showSuspense(calendar);
    try {
      const stories = await readStories(
        (input, init) =>
          fetch(input, {
            ...init,
            signal: AbortSignal.any([controller.signal, ...(init?.signal ? [init.signal] : [])]),
          }),
        HISTORY_PAGES,
      );
      if (controller.signal.aborted) return;
      days = storyDays(stories);
      if (days.length) unmountCalendar = mountCalendar(calendar, days, openDay);
      else noCalendar("No stories yet.");
    } catch {
      if (!controller.signal.aborted) noCalendar("Bluesky couldn't be read. Reload to try again.");
    } finally {
      if (loading === controller) loading = undefined;
    }
  }

  function follow(): void {
    const isOwner = getBlueskyAuthSnapshot().profile?.did === owner;
    if (calendarSwitch) calendarSwitch.hidden = !isOwner;
    if (!isOwner) showCalendar(false);
  }

  function showCalendar(on: boolean): void {
    calendarSwitch?.setAttribute("aria-pressed", String(on));
    root.toggleAttribute("data-calendar", on);
    if (on) void load();
    else clear();
  }
  const switchView = () => showCalendar(!root.hasAttribute("data-calendar"));
  calendarSwitch?.addEventListener("click", switchView);

  const unsubscribe = subscribeBlueskyAuth(follow);
  follow();
  return () => {
    unmountStrip?.();
    calendarSwitch?.removeEventListener("click", switchView);
    unsubscribe();
    clear();
  };
}
