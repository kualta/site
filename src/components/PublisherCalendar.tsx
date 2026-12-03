import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Input } from "@/components/arc/input/input";
import { Textarea } from "@/components/arc/textarea/textarea";
import { ChevronLeftIcon, ChevronRightIcon, CommentIcon, ImageIcon, VideoIcon } from "@/components/icons";
import PlatformIcon from "./PlatformIcon";
import PublisherChinese, { type ChineseDraft } from "./PublisherChinese";
import PublisherSteady from "./PublisherSteady";
import type { CalendarPost, CalendarTarget } from "@/lib/publisher/calendar";
import { needsTitle, platformNames, postLabel, type Platform } from "@/lib/publisher/presets";
import { previewSources, storedThumbnail } from "@/lib/publisher/preview";
import { readMonth } from "@/lib/publisher/route";
import { localInput, SCHEDULE_WINDOW } from "@/lib/publisher/schedule";
import { parseTags, problem, renderVariant } from "@/lib/publisher/variants";

type Props = {
  request: (path: string, body?: unknown, method?: string) => Promise<any>;
  onError: (message: string) => void;
  /** The tab's address query, which holds its month. */
  search: string;
  onNavigate: (search: string, replace?: boolean) => void;
  /** Changes when the composer queues or schedules a post, so the month is read again. */
  postsVersion: number;
};

const kindIcons = { text: CommentIcon, photo: ImageIcon, video: VideoIcon, mixed: VideoIcon };

/** A destination's state in a word: what the calendar marks it with. */
function stateOf(
  target: CalendarTarget,
): "published" | "scheduled" | "queued" | "failed" | "check" | "deleted" | "stopped" {
  if (target.deleted) return "deleted";
  if (target.scheduled) return "scheduled";
  if (target.stopped) return "stopped";
  switch (target.state) {
    case "succeeded":
      return "published";
    case "queued":
    case "working":
      return "queued";
    case "failed":
      return "failed";
    default:
      return "check";
  }
}
const stateWords = {
  published: "Published",
  scheduled: "Scheduled for",
  queued: "Publishing",
  failed: "Failed",
  check: "Check the platform",
  deleted: "Deleted",
  stopped: "Stopped",
};
const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const clock = (time: number) => new Date(time).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
/** The week's first day in the reader's locale, Sunday 0; Monday where the browser can't say. */
function firstWeekday(): number {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number } };
    const first = locale.getWeekInfo?.().firstDay;
    return first ? first % 7 : 1;
  } catch {
    return 1;
  }
}
/** Six whole weeks from the month's first, whatever its length, so every month takes the same room. */
function monthGrid(month: string): Date[] {
  const [year, index] = month.split("-").map(Number);
  const before = (new Date(year, index - 1, 1).getDay() - firstWeekday() + 7) % 7;
  return Array.from({ length: 42 }, (_, day) => new Date(year, index - 1, 1 - before + day));
}
function shiftMonth(month: string, by: number): string {
  const [year, index] = month.split("-").map(Number);
  const date = new Date(year, index - 1 + by, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** A small picture of the post: its kept thumbnail, cover, YouTube still or first photo, never a video file. */
function Thumb({ post }: { post: CalendarPost }) {
  const sources = previewSources(
    post,
    post.targets.map((target) => target.url),
    post.thumbnail ? storedThumbnail(post.id, post.thumbnail) : null,
  ).filter((source) => !source.video);
  const [failed, setFailed] = useState(0);
  const Icon = kindIcons[post.kind] ?? ImageIcon;
  const source = sources[failed];
  return (
    <span className="publisher-calendar-thumb">
      {source ? (
        <img src={source.src} alt="" loading="lazy" onError={() => setFailed((n) => n + 1)} />
      ) : (
        <Icon size={14} />
      )}
    </span>
  );
}

/** A destination that hasn't gone out and isn't going now, so it can take another time. */
const movable = (target: CalendarTarget) => target.state === "queued" || target.stopped;
/** The same time of day on another day. */
function onDay(time: number, day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  const at = new Date(time);
  return new Date(year, month - 1, date, at.getHours(), at.getMinutes()).getTime();
}
/** The latest a post can go out: within the next week, and before its uploads expire. */
const latest = (post: CalendarPost) => Math.min(Date.now() + SCHEDULE_WINDOW, post.expires ?? Number.POSITIVE_INFINITY);
/** A destination's time as its field starts: its scheduled one, or none for one waiting on the laptop or stopped. */
const startingTime = (target: CalendarTarget) => (target.scheduled ? localInput(target.at) : "");
const briefPlatforms: Platform[] = ["twitter", "bluesky", "farcaster"];
const namesOf = (list: Platform[]) => list.map((platform) => platformNames[platform]).join(", ");

type Words = { title: string; caption: string; tags: string; short: string; zh?: ChineseDraft };
const wordsOf = (post: CalendarPost): Words => ({
  title: post.title,
  caption: post.caption,
  tags: post.tags.join(" "),
  short: post.short,
  ...(post.zh ? { zh: { title: post.zh.title, text: post.zh.text, topics: post.zh.topics.join(" ") } } : {}),
});

/**
 * One post: each destination with its state, a time for each still to go out and a way to cancel it, and the post's
 * words while any destination is left to publish them. Saving sends only what changed.
 */
function PostEditor({
  post,
  request,
  onError,
  onClose,
  onChanged,
}: Pick<Props, "request" | "onError"> & { post: CalendarPost; onClose: () => void; onChanged: () => void }) {
  // Closed, it leaves before it's taken away.
  const [shown, setShown] = useState(true);
  function close() {
    setShown(false);
    window.setTimeout(onClose, 200);
  }
  // Where its words can still change: destinations waiting, stopped, or failed and so retried as edited.
  const open = [
    ...new Set(post.targets.filter((t) => t.state === "queued" || t.state === "failed").map((t) => t.platform)),
  ];
  const [initial] = useState(() => wordsOf(post));
  const [words, setWords] = useState(initial);
  const [times, setTimes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [translating, setTranslating] = useState(false);
  const edit = (patch: Partial<Words>) => setWords((current) => ({ ...current, ...patch }));
  const text = {
    title: words.title,
    caption: words.caption,
    tags: parseTags(words.tags),
    short: words.short,
    ...(words.zh ? { zh: { ...words.zh, topics: parseTags(words.zh.topics) } } : {}),
  };
  const titled = open.filter((platform) => needsTitle(platform, post.kind));
  const brief = open.filter((platform) => briefPlatforms.includes(platform));
  const chinese = open.includes("xiaohongshu") && words.zh;
  const problems = [
    ...(titled.length && !words.title.trim() ? [`Add a title for ${namesOf(titled)}.`] : []),
    ...open.flatMap((platform) => {
      const issue = problem(platform, renderVariant(platform, text));
      return issue ? [`${platformNames[platform]}: ${issue}`] : [];
    }),
  ];
  const changedWords = open.length > 0 && JSON.stringify(words) !== JSON.stringify(initial);
  const moved = post.targets.filter(
    (target) => movable(target) && times[target.id] !== undefined && times[target.id] !== startingTime(target),
  );
  const sorted = [...post.targets].sort((a, b) => a.at - b.at);

  async function save() {
    setBusy(true);
    onError("");
    try {
      if (changedWords) await request("edit", { job: post.id, ...text });
      for (const target of moved) {
        const at = new Date(times[target.id]).getTime();
        if (!Number.isFinite(at)) throw new Error(`Choose a day and time for ${platformNames[target.platform]}.`);
        await request("reschedule", { job: post.id, target: target.id, at });
      }
      close();
    } catch (error) {
      onError((error as Error).message);
    } finally {
      onChanged();
      setBusy(false);
    }
  }
  async function stop(target: CalendarTarget) {
    setBusy(true);
    onError("");
    try {
      await request("stop", { job: post.id, target: target.id });
      setTimes((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== target.id)));
    } catch (error) {
      onError((error as Error).message);
    } finally {
      onChanged();
      setBusy(false);
    }
  }
  async function translate() {
    setTranslating(true);
    onError("");
    try {
      const draft = await request("translate", { title: words.title, text: words.caption, tags: text.tags });
      edit({ zh: { title: draft.title, text: draft.text, topics: draft.topics.join(" ") } });
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setTranslating(false);
    }
  }

  return (
    <Dialog open={shown} onOpenChange={(open) => !open && close()}>
      <DialogContent title={postLabel(post)} className="publisher-editor">
        <form
          className="publisher publisher-layer"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <ul className="publisher-calendar-destinations">
            {sorted.map((target) => {
              const name = platformNames[target.platform];
              const state = stateOf(target);
              return (
                <li key={target.id} data-state={state}>
                  <span>
                    <PlatformIcon platform={target.platform} size={14} />
                    {name}
                  </span>
                  {movable(target) ? (
                    <label className="publisher-raw">
                      <PublisherSteady among={["Scheduled for"]}>{stateWords[state]}</PublisherSteady>
                      <input
                        className="publisher-raw"
                        type="datetime-local"
                        aria-label={`Time for ${name}`}
                        value={times[target.id] ?? startingTime(target)}
                        min={localInput(Date.now())}
                        max={localInput(latest(post))}
                        disabled={busy}
                        onChange={(event) => setTimes((current) => ({ ...current, [target.id]: event.target.value }))}
                      />
                    </label>
                  ) : (
                    <span>
                      {stateWords[state]}{" "}
                      {new Date(target.at).toLocaleString(undefined, {
                        weekday: "short",
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      {target.url && state === "published" && (
                        <>
                          {" · "}
                          <a href={target.url} target="_blank" rel="noreferrer">
                            Open
                          </a>
                        </>
                      )}
                    </span>
                  )}
                  {(target.state === "queued" || target.state === "working") && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      aria-label={`${target.state === "queued" ? "Cancel" : "Stop"} publishing to ${name}`}
                      onClick={() => void stop(target)}
                    >
                      {target.state === "queued" ? "Cancel" : "Stop"}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {open.length > 0 && (
            <>
              {titled.length > 0 && (
                <div className="publisher-field">
                  <Input
                    label={`Title · ${namesOf(titled)}`}
                    value={words.title}
                    maxLength={100}
                    disabled={busy}
                    onChange={(event) => edit({ title: event.target.value })}
                  />
                </div>
              )}
              <div className="publisher-field">
                <Textarea
                  label="Caption"
                  value={words.caption}
                  maxLength={5000}
                  rows={5}
                  disabled={busy}
                  onChange={(event) => edit({ caption: event.target.value })}
                />
              </div>
              <div className="publisher-field">
                <Input
                  label="Tags"
                  value={words.tags}
                  maxLength={1000}
                  disabled={busy}
                  onChange={(event) => edit({ tags: event.target.value })}
                  placeholder="#travel #bogota"
                />
              </div>
              {brief.length > 0 && (
                <div className="publisher-field">
                  <Textarea
                    label={`Short version · ${namesOf(brief)}`}
                    value={words.short}
                    maxLength={1000}
                    rows={3}
                    disabled={busy}
                    onChange={(event) => edit({ short: event.target.value })}
                  />
                </div>
              )}
              {chinese && (
                <PublisherChinese
                  value={chinese}
                  onChange={(zh) => edit({ zh })}
                  onTranslate={() => void translate()}
                  translating={translating}
                  canTranslate={Boolean(words.title.trim() || words.caption.trim())}
                  disabled={busy}
                />
              )}
            </>
          )}
          {/* Kept in view however long the post is, with why it can't be saved yet. */}
          {(open.length > 0 || post.targets.some(movable)) && (
            <div className="publisher-calendar-editor-foot">
              <p className="publisher-note" data-problem={problems.length > 0 || undefined}>
                {problems.join(" ")}
              </p>
              <Button
                type="submit"
                className="publish-button publisher-wide"
                disabled={busy || problems.length > 0 || !(changedWords || moved.length)}
              >
                <PublisherSteady among={["Saving…"]}>{busy ? "Saving…" : "Save"}</PublisherSteady>
              </Button>
            </div>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Drag = { post: CalendarPost; day: string; targets: CalendarTarget[] };

const LEGEND = "Filled: published. Outlined: scheduled. Struck through: failed or deleted.";

/** A month's room, with no month in it yet. */
function MonthFrame() {
  return (
    <section className="publisher-calendar" aria-label="Calendar" aria-busy="true">
      <div className="publisher-calendar-head">
        <h1>&nbsp;</h1>
        <div className="publisher-actions">
          <Button variant="secondary" size="sm" aria-label="Previous month" disabled>
            <ChevronLeftIcon size={16} />
          </Button>
          <Button variant="secondary" size="sm" disabled>
            Today
          </Button>
          <Button variant="secondary" size="sm" aria-label="Next month" disabled>
            <ChevronRightIcon size={16} />
          </Button>
        </div>
      </div>
      <p className="publisher-note">{LEGEND}</p>
      <div className="publisher-calendar-grid">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={`name-${i}`} className="publisher-calendar-weekday">
            &nbsp;
          </div>
        ))}
        {Array.from({ length: 42 }, (_, i) => (
          <div key={`day-${i}`} className="publisher-calendar-day" data-empty />
        ))}
      </div>
    </section>
  );
}

/**
 * Posts on a month grid, on the days they published or are scheduled to, each platform marked with its state. A post
 * with destinations still to go drags to another day; clicking one opens it to edit. A day with more than fits scrolls.
 */
function Month({ request, onError, search, onNavigate, postsVersion }: Props) {
  const month = readMonth(search);
  const days = useMemo(() => monthGrid(month), [month]);
  const [posts, setPosts] = useState<CalendarPost[]>([]);
  const [loading, setLoading] = useState(true);
  // Bumped after a change made here, so the month is read again.
  const [reads, setReads] = useState(0);
  const reread = () => setReads((n) => n + 1);
  const [editing, setEditing] = useState<string | null>(null);
  // Each opening is its own editor: one that's still leaving can't close the one opened after it.
  const [opened, setOpened] = useState(0);
  const newest = useRef(0);
  newest.current = opened;
  // The post under the pointer or keyboard focus: its entries on every day stand out, the rest fade back.
  const [hovered, setHovered] = useState<string | null>(null);
  const leave = (id: string) => setHovered((current) => (current === id ? null : current));
  // The destinations a drag carries, from the day it started on, and the day it's over now.
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dropDay, setDropDay] = useState<string | null>(null);
  const from = days[0].getTime();
  // The midnight after the grid's last day; a fixed 24 hours would be off by one across a daylight-saving change.
  const last = days[days.length - 1];
  const to = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).getTime();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a newly queued, scheduled or edited post is the trigger to read again
  useEffect(() => {
    let active = true;
    setLoading(true);
    request(`calendar?from=${from}&to=${to}`)
      .then((result) => active && setPosts(result.posts))
      .catch((error) => active && onError((error as Error).message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [request, onError, from, to, postsVersion, reads]);
  // Each day's posts, with only the destinations that fall on it.
  const byDay = useMemo(() => {
    const map = new Map<string, { post: CalendarPost; targets: CalendarTarget[] }[]>();
    for (const post of posts)
      for (const target of post.targets) {
        const key = dayKey(new Date(target.at));
        const entries = map.get(key) ?? [];
        const entry = entries.find((item) => item.post.id === post.id);
        if (entry) entry.targets.push(target);
        else entries.push({ post, targets: [target] });
        map.set(key, entries);
      }
    for (const entries of map.values()) entries.sort((a, b) => a.targets[0].at - b.targets[0].at);
    return map;
  }, [posts]);
  const today = dayKey(new Date());
  const [year, index] = month.split("-").map(Number);
  const title = new Date(year, index - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const go = (next: string) => {
    setEditing(null);
    onNavigate(next === readMonth("") ? "" : `?month=${next}`);
  };
  const weekdays = days.slice(0, 7).map((date) => date.toLocaleDateString(undefined, { weekday: "short" }));
  const editingPost = editing ? posts.find((post) => post.id === editing) : undefined;
  /** Whether the dragged destinations can move to a day: each at its time of day there, in the future and in time. */
  function fits(day: string): boolean {
    if (!drag || day === drag.day) return false;
    const limit = latest(drag.post);
    return drag.targets.every((target) => {
      const at = onDay(target.at, day);
      return at > Date.now() && at <= limit;
    });
  }
  function endDrag() {
    setDrag(null);
    setDropDay(null);
  }
  async function move({ post, targets }: Drag, day: string) {
    endDrag();
    const times = new Map(targets.map((target) => [target.id, onDay(target.at, day)]));
    // It shows on the new day at once; the month is read again once every time is saved.
    setPosts((current) =>
      current.map((item) =>
        item.id !== post.id
          ? item
          : {
              ...item,
              targets: item.targets.map((target) => {
                const at = times.get(target.id);
                return at === undefined
                  ? target
                  : { ...target, state: "queued" as const, at, scheduled: true, stopped: false };
              }),
            },
      ),
    );
    onError("");
    try {
      for (const [target, at] of times) await request("reschedule", { job: post.id, target, at });
    } catch (error) {
      onError((error as Error).message);
    } finally {
      reread();
    }
  }

  return (
    <section
      className="publisher-calendar"
      aria-labelledby="publisher-calendar-title"
      data-loading={loading || undefined}
    >
      <div className="publisher-calendar-head">
        <h1 id="publisher-calendar-title">{title}</h1>
        <div className="publisher-actions">
          <Button variant="secondary" size="sm" aria-label="Previous month" onClick={() => go(shiftMonth(month, -1))}>
            <ChevronLeftIcon size={16} />
          </Button>
          <Button variant="secondary" size="sm" disabled={month === readMonth("")} onClick={() => go(readMonth(""))}>
            Today
          </Button>
          <Button variant="secondary" size="sm" aria-label="Next month" onClick={() => go(shiftMonth(month, 1))}>
            <ChevronRightIcon size={16} />
          </Button>
        </div>
      </div>
      <p className="publisher-note">{LEGEND}</p>
      <div className="publisher-calendar-grid" data-hovered={hovered !== null || undefined}>
        {weekdays.map((name) => (
          <div key={name} className="publisher-calendar-weekday" aria-hidden="true">
            {name}
          </div>
        ))}
        {days.map((date, cell) => {
          const key = dayKey(date);
          const entries = byDay.get(key) ?? [];
          const droppable = fits(key);
          return (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: the cell stays where it is; turning the month changes its day
              key={cell}
              className="publisher-calendar-day"
              data-outside={date.getMonth() !== index - 1 || undefined}
              data-today={key === today || undefined}
              data-empty={!entries.length || undefined}
              data-droppable={droppable || undefined}
              data-drop={(droppable && dropDay === key) || undefined}
              onDragOver={(event) => {
                if (!droppable) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDropDay(key);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setDropDay((current) => (current === key ? null : current));
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (drag && droppable) void move(drag, key);
              }}
            >
              <time dateTime={key}>
                <span className="publisher-calendar-weekname">
                  {date.toLocaleDateString(undefined, { weekday: "short" })}{" "}
                </span>
                {date.getDate()}
              </time>
              <div className="publisher-calendar-posts">
                {entries.map(({ post, targets }) => {
                  const carried = targets.filter(movable);
                  return (
                    <button
                      type="button"
                      key={post.id}
                      className="publisher-raw publisher-calendar-post"
                      aria-haspopup="dialog"
                      draggable={carried.length > 0}
                      data-related={hovered === post.id || undefined}
                      data-carried={(drag?.post.id === post.id && drag.day === key) || undefined}
                      // A tap would only flash it, so touch leaves it out; a click's focus doesn't hold it either.
                      onPointerEnter={(event) => event.pointerType !== "touch" && setHovered(post.id)}
                      onPointerLeave={() => leave(post.id)}
                      onFocus={(event) => event.currentTarget.matches(":focus-visible") && setHovered(post.id)}
                      onBlur={() => leave(post.id)}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move";
                        // Firefox starts a drag only with something to carry.
                        event.dataTransfer.setData("text/plain", postLabel(post));
                        setHovered(null);
                        // After the browser has its picture of the post, so the picture isn't the faded original.
                        setTimeout(() => setDrag({ post, day: key, targets: carried }));
                      }}
                      onDragEnd={endDrag}
                      onClick={() => {
                        setEditing(post.id);
                        setOpened((n) => n + 1);
                      }}
                    >
                      <Thumb post={post} />
                      <span className="publisher-calendar-text">
                        <span className="publisher-calendar-label">
                          <small>{clock(targets[0].at)}</small> {postLabel(post)}
                        </span>
                        <span className="publisher-calendar-marks">
                          {targets.map((target) => {
                            const state = stateOf(target);
                            const label = `${platformNames[target.platform]}: ${stateWords[state]} ${clock(target.at)}`;
                            return (
                              <span
                                key={target.id}
                                className="publisher-calendar-mark"
                                role="img"
                                aria-label={label}
                                title={label}
                                data-state={state}
                                data-platform={target.platform}
                              >
                                <PlatformIcon platform={target.platform} size={13} />
                              </span>
                            );
                          })}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {editingPost && (
        <PostEditor
          key={opened}
          post={editingPost}
          request={request}
          onError={onError}
          onClose={() => newest.current === opened && setEditing(null)}
          onChanged={reread}
        />
      )}
    </section>
  );
}

/**
 * The calendar. Which day a week starts on, which day is today and what the month is called are this reader's, which
 * the server doesn't know, so it sends the month's frame and the browser fills it in before it draws.
 */
export default function PublisherCalendar(props: Props) {
  const [here, setHere] = useState(false);
  useLayoutEffect(() => setHere(true), []);
  return here ? <Month {...props} /> : <MonthFrame />;
}
