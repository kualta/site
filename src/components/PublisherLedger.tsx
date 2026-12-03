import { Button } from "@/components/arc/button/button";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { useEffect, useRef, useState } from "react";
import { CameraIcon, CloudIcon, type IconComponent, LaptopIcon, PlayIcon, YoutubeIcon } from "@/components/icons";
import PublisherArchivePlayer, { type Step } from "./PublisherArchivePlayer";
import PublisherProject from "./PublisherProject";
import { clipNumber, clock, type FootageView, readFootageView, writeFootageView } from "@/lib/publisher/archive-view";
import type { Content, PiecePost } from "@/lib/publisher/content";
import { dayLabel, momentLabel } from "@/lib/publisher/dates";
import {
  archiveCost,
  dayOf,
  type FootageLink,
  filmPosts,
  filmsByClip,
  type Ledger,
  type LedgerClip,
  ledgerKey,
  lost,
  storage,
  thumbUrl,
} from "@/lib/publisher/ledger";
import { type DayKeeping, keepState } from "@/lib/publisher/mac";

interface Props {
  request: (path: string) => Promise<any>;
  /** The ledger as last read (PublisherFootage reads it), and why reading it last failed. */
  ledger: Ledger | null;
  error: string | null;
  /** How the Mac keeps each shoot day, and the asks to change it, for the days' headings; null until it's said. */
  keeping: DayKeeping | null;
  /** The clip going up to YouTube now, by its graded file's name, and how far it is. */
  uploading: { name: string; share: number } | null;
  /** Opens the clip in the Grade tab. */
  onGrade: (clip: string) => void;
  /** Where a post's numbers are. */
  statsHref: (job: string) => string;
  /** The tab's address query, which holds the clip playing. */
  search: string;
  onNavigate: (search: string, replace?: boolean) => void;
}

/** The clips whose original is in a place: on the camera, on this Mac, in the cloud. */
const FILTERS = {
  all: { name: "All", shows: () => true },
  camera: { name: "Camera", shows: (c: LedgerClip) => c.original.camera },
  mac: { name: "Mac", shows: (c: LedgerClip) => c.original.mac },
  cloud: { name: "Cloud", shows: (c: LedgerClip) => c.original.cloudflare },
} as const;
type Filter = keyof typeof FILTERS;
const FILTER_KEY = "publisher.footageFilter";
/** How big each clip's card is: Small fits a day on a screen; Large is enough to judge a shot. */
const SIZES = { small: "Small", medium: "Medium", large: "Large" } as const;
type Size = keyof typeof SIZES;
const SIZE_KEY = "publisher.footageThumbs";

/** Where a clip's original is, and whether it's on YouTube, each in its own place at the foot of its card. */
const PLACES: { name: string; has: (c: LedgerClip) => boolean; Icon: IconComponent }[] = [
  { name: "Camera", has: (c) => c.original.camera, Icon: CameraIcon },
  { name: "Mac", has: (c) => c.original.mac, Icon: LaptopIcon },
  { name: "Cloud", has: (c) => c.original.cloudflare, Icon: CloudIcon },
  { name: "YouTube", has: (c) => Boolean(c.graded?.youtube), Icon: YoutubeIcon },
];

/** A choice kept in this browser, or `fallback` where there's none (or no storage: a private window, the server). */
function saved<T extends string>(key: string, options: Record<T, unknown>, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value && value in options ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}
function keep(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

/** A file size as Finder shows it: 980 KB, 8.4 MB, 104 MB, 1.2 GB. */
function fileSize(bytes: number) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e7) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}
const when = (iso: string) => momentLabel(Date.parse(iso));
/** A shoot day as its heading names it: "Sun 8 Nov", with its year when it isn't this one. */
const dayName = (day: string) => (day ? dayLabel(day, { weekday: true }) : "Date unknown");
/** A shoot day's heading: "Sun 8 Nov · 30 clips". */
const dayText = (day: string, count: number) => `${dayName(day)} · ${count} ${count === 1 ? "clip" : "clips"}`;
const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/**
 * A clip's card, the button that opens it: its picture from the archive, else its YouTube video's, else an empty frame
 * the same size, with its length; its number and the time it was shot under it, and where it is. The clip going up to
 * YouTube says how far; one with no copy left says so, and opens to what's known of it without playing.
 */
function Card({
  clip,
  record,
  share,
  onOpen,
}: {
  clip: string;
  record: LedgerClip;
  share: number | null;
  onOpen: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const video = record.graded?.youtube?.video;
  let src: string | null = null;
  if (record.thumb) src = thumbUrl(clip, record.thumb);
  else if (video) src = `https://i.ytimg.com/vi/${encodeURIComponent(video)}/mqdefault.jpg`;
  const gone = lost(record);
  const number = clipNumber(record.name);
  let badge: { text: string; tone: string } | null = null;
  if (share !== null) badge = { text: `Uploading ${share}%`, tone: "busy" };
  else if (gone) badge = { text: "No copy left", tone: "bad" };
  return (
    <button
      type="button"
      className="publisher-raw publisher-ledger-card"
      data-clip={clip}
      data-lost={gone || undefined}
      aria-label={gone ? `Clip ${number}: no copy left` : `Play clip ${number}`}
      onClick={onOpen}
    >
      <span className="publisher-ledger-thumb">
        {src && !failed && <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />}
        {badge && (
          <span className="publisher-ledger-badge" data-tone={badge.tone}>
            {badge.text}
          </span>
        )}
        {record.duration ? <span className="length">{clock(record.duration)}</span> : null}
        {!gone && (
          <span className="play">
            <PlayIcon />
          </span>
        )}
      </span>
      <span className="publisher-ledger-caption">
        <b>{number}</b>
        <span>{record.recorded?.slice(11, 16) ?? ""}</span>
        <span className="publisher-ledger-places">
          {PLACES.map(({ name, has, Icon }) => (
            <span key={name} data-place={name} data-has={has(record) || undefined}>
              <Icon size={12} />
            </span>
          ))}
        </span>
      </span>
    </button>
  );
}

/**
 * A shoot day's heading, held at the top of the window while its clips scroll under it: its date and how many of its
 * clips are shown, then how it's kept on this Mac and its Keep or Offload (`keepState`), once the Mac has said its days.
 */
function DayHead({ id, day, count, keeping }: { id: string; day: string; count: number; keeping: DayKeeping | null }) {
  const state = keeping && keepState(day, keeping);
  const keep = state?.keep ?? null;
  const here = keeping?.days.find((one) => one.day === day);
  let title: string | undefined;
  if (keep === true) title = "Its clips stay on this Mac: Mac → Cloud doesn't send them";
  else if (keep === false)
    title = `Mac → Cloud sends its clips, and each leaves this Mac once it's safe there${
      here?.bytes ? ` (${gb(here.bytes)} here)` : ""
    }`;
  return (
    <div className="publisher-ledger-dayhead">
      <h3 id={id} className="publisher-ledger-day">
        {dayText(day, count)}
      </h3>
      {state && (
        <span className="publisher-ledger-kept" data-tone={state.tone} title={state.title}>
          {state.text}
        </span>
      )}
      {keeping && keep !== null && (
        <Button
          variant="secondary"
          size="sm"
          disabled={keeping.busy}
          aria-label={keep ? `Keep ${dayName(day)} on this Mac` : `Offload ${dayName(day)} to the cloud`}
          title={title}
          onClick={() => keeping.onKeep([day], keep)}
        >
          {keep ? "Keep" : "Offload"}
        </Button>
      )}
    </div>
  );
}

/**
 * The footage ledger: every clip the grade app has seen as a card in a grid, newest day first, under its day's heading,
 * which says how the Mac keeps the day, and keeps it or lets it go. Graded copies aren't kept, so they aren't shown. A
 * card opens its clip: the player, from the Mac where it can and else from the cloud, with all that's known of it (its
 * file, grade, where its copies are, its films) and Grade and Finder; its address keeps it open.
 */
export default function PublisherLedger({
  request,
  ledger,
  error,
  keeping,
  uploading,
  onGrade,
  statsHref,
  search,
  onNavigate,
}: Props) {
  // Each film's post, from the Pipeline piece with its number or that names it: read once, as nothing here changes them.
  // What each post went out to, by its job, for a film's page; null until read, so a page opened by its address shows its
  // post as it opens.
  const [posted, setPosted] = useState(new Map<string, string>());
  const [posts, setPosts] = useState<Map<string, PiecePost> | null>(null);
  useEffect(() => {
    let active = true;
    Promise.all([request("footage/links"), request("content")])
      .then(([{ links }, { items }]: [{ links: Record<string, FootageLink> }, { items: Content[] }]) => {
        if (!active) return;
        setPosted(filmPosts(items, links));
        setPosts(new Map(items.flatMap((piece) => (piece.job_id && piece.post ? [[piece.job_id, piece.post]] : []))));
      })
      .catch(() => {
        if (active) setPosts(new Map());
      });
    return () => {
      active = false;
    };
  }, [request]);
  const [filter, setFilter] = useState<Filter>(() => saved(FILTER_KEY, FILTERS, "all"));
  const [size, setSize] = useState<Size>(() => saved(SIZE_KEY, SIZES, "small"));
  // The way the player was stepped to the clip it's on, whose button keeps the focus; none when a card opened it.
  const [arrived, setArrived] = useState<Step | null>(null);

  // The clip playing, by its address: the ledger's key for it, or as the address names it.
  const view = readFootageView(search);
  const playing = view.clip && ledger ? ledgerKey(ledger, view.clip) ?? view.clip : view.clip;
  // Closed, the player hands the focus back to the card it was on, unless a film's page took its place.
  const grid = useRef<HTMLDivElement>(null);
  const was = useRef<string | null>(null);
  useEffect(() => {
    const before = was.current;
    was.current = playing;
    if (!before || playing || view.project) return;
    grid.current?.querySelector<HTMLElement>(`.publisher-ledger-card[data-clip="${CSS.escape(before)}"]`)?.focus();
  });

  if (!ledger)
    return (
      <section className="publisher-ledger" aria-label="Footage ledger">
        <p className="publisher-note">{error ?? "Reading…"}</p>
      </section>
    );
  const entries = Object.entries(ledger.clips);
  const shows = FILTERS[filter].shows;
  // Newest day first; within a day, in the order they were shot.
  const shown = entries
    .filter(([, c]) => shows(c))
    .sort(([, a], [, b]) => {
      const [da, db] = [a.recorded?.slice(0, 10) ?? "", b.recorded?.slice(0, 10) ?? ""];
      return da === db ? (a.recorded ?? "").localeCompare(b.recorded ?? "") : db.localeCompare(da);
    });
  const days = new Map<string, [string, LedgerClip][]>();
  for (const entry of shown) {
    const day = entry[1].recorded?.slice(0, 10) ?? "";
    const list = days.get(day) ?? [];
    list.push(entry);
    days.set(day, list);
  }
  const { camera } = ledger;
  const asOf =
    !camera.mounted && camera.seenAt
      ? `As of ${when(camera.seenAt)}, when the ${camera.name} was last plugged in`
      : undefined;
  const live = uploading?.name.replace(/\.[^.]+$/, "").toLowerCase();
  const shareOf = (key: string) => (uploading && live === key.toLowerCase() ? uploading.share : null);
  const films = filmsByClip(ledger);

  // The clip playing, by its address: the ledger's record of it, and the day the cloud files it under. A clip the ledger
  // doesn't know opens only with a day in its address. Or the film whose page is open.
  const show = (shown: Partial<FootageView>, replace = false) =>
    onNavigate(writeFootageView({ clip: null, day: null, project: null, ...shown }), replace);
  const go = (clip: string | null, replace = false) => show({ clip }, replace);
  const openFilm = view.project;
  const openJob = openFilm ? posted.get(openFilm) : undefined;
  const openRecord = playing ? ledger.clips[playing] : undefined;
  const openDay = view.day ?? (openRecord ? dayOf(openRecord) : "");
  // The clips either side of it in the grid, as shown, to step to; stepping takes its place in the history, so Back
  // still closes the player.
  const order = shown.map(([key]) => key);
  const at = openRecord && playing ? order.indexOf(playing) : -1;
  const previous = at > 0 ? order[at - 1] : null;
  const next = at >= 0 && at < order.length - 1 ? order[at + 1] : null;

  const kept = storage(Object.values(ledger.clips));
  const weight = (bytes: number) => (bytes ? fileSize(bytes) : "0 GB");
  // A line each whatever it says, so the figures above keep their places.
  const originals = ({ clips }: { clips: number }) =>
    clips ? `${clips} ${clips === 1 ? "original" : "originals"}` : " ";
  const cost = archiveCost(kept.cloudflare.bytes);
  let monthly = " ";
  if (kept.cloudflare.bytes) monthly = cost < 0.005 ? "Under $0.01 a month" : `$${cost.toFixed(2)} a month`;

  return (
    <section className="publisher-ledger" aria-label="Footage ledger">
      <dl className="publisher-ledger-storage" aria-label="Where the footage is">
        <div>
          <dt>Camera</dt>
          <dd>
            {weight(kept.camera.bytes)}
            <small>
              {kept.camera.clips} {kept.camera.clips === 1 ? "clip" : "clips"}
              {asOf && camera.seenAt ? ` · as of ${when(camera.seenAt)}` : ""}
            </small>
          </dd>
        </div>
        <div>
          <dt>Mac</dt>
          <dd>
            {weight(kept.mac.bytes)}
            <small>{originals(kept.mac)}</small>
          </dd>
        </div>
        <div>
          <dt>Cloud</dt>
          <dd>
            {weight(kept.cloudflare.bytes)}
            <small>{originals(kept.cloudflare)}</small>
            <small title="R2 Infrequent Access: $0.01 a GB-month, no free tier">{monthly}</small>
          </dd>
        </div>
        <div>
          <dt>YouTube</dt>
          <dd>{`${kept.youtube.videos} ${kept.youtube.videos === 1 ? "video" : "videos"}`}</dd>
        </div>
      </dl>
      <div className="publisher-ledger-head">
        <p className="publisher-note" title={error ?? undefined}>
          {error ?? `Updated ${when(ledger.updatedAt)}`}
        </p>
        <SegmentedControl
          className="publisher-ledger-filters"
          label="Show"
          value={filter}
          onValueChange={(key) => {
            setFilter(key as Filter);
            keep(FILTER_KEY, key);
          }}
          options={(Object.keys(FILTERS) as Filter[]).map((key) => ({
            value: key,
            label: FILTERS[key].name,
            accessory: (
              <>
                {" "}
                <span className="publisher-ledger-count" style={{ minWidth: `${String(entries.length).length}ch` }}>
                  {entries.filter(([, c]) => FILTERS[key].shows(c)).length}
                </span>
              </>
            ),
          }))}
        />
        <SegmentedControl
          className="publisher-ledger-sizes"
          label="Thumbnails"
          value={size}
          onValueChange={(key) => {
            setSize(key as Size);
            keep(SIZE_KEY, key);
          }}
          options={(Object.keys(SIZES) as Size[]).map((key) => ({ value: key, label: SIZES[key] }))}
        />
      </div>
      <div ref={grid} className="publisher-ledger-days" data-size={size}>
        {[...days].map(([day, rows]) => {
          const id = `publisher-ledger-day-${day || "unknown"}`;
          return (
            <section key={day} className="publisher-ledger-group" data-day={day} aria-labelledby={id}>
              <DayHead id={id} day={day} count={rows.length} keeping={keeping} />
              <ul className="publisher-ledger-grid">
                {rows.map(([key, c]) => (
                  <li key={key}>
                    <Card
                      clip={key}
                      record={c}
                      share={shareOf(key)}
                      onOpen={() => {
                        setArrived(null);
                        go(key);
                      }}
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {!shown.length && <p className="publisher-note">Nothing here.</p>}
      </div>
      {playing && (openRecord || openDay) && (
        <PublisherArchivePlayer
          key={playing}
          stem={playing}
          day={openDay}
          record={openRecord}
          films={films.get(playing) ?? []}
          uploading={shareOf(playing)}
          cameraNote={asOf}
          request={request}
          previous={previous}
          next={next}
          arrived={arrived}
          onStep={(clip, way) => {
            setArrived(way);
            go(clip, true);
          }}
          onFilm={(project) => show({ project })}
          onClose={() => go(null)}
          onGrade={(file) => {
            // Gone to grade, the player is closed: coming back to this tab doesn't open it again.
            go(null, true);
            onGrade(file);
          }}
        />
      )}
      {/* A film's page waits for its post to be read, so it opens whole. */}
      {openFilm && posts && (
        <PublisherProject
          key={openFilm}
          name={openFilm}
          project={ledger.projects?.[openFilm]}
          clips={(ledger.projects?.[openFilm]?.clips ?? []).flatMap((key) =>
            ledger.clips[key] ? [[key, ledger.clips[key]] as [string, LedgerClip]] : [],
          )}
          job={openJob}
          post={openJob ? posts.get(openJob) : undefined}
          statsHref={statsHref}
          onClose={() => go(null)}
          onClip={(clip) => {
            setArrived(null);
            go(clip);
          }}
        />
      )}
    </section>
  );
}
