import { Button } from "@/components/arc/button/button";
import { Fragment, type KeyboardEvent, type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  MaximizeIcon,
  MinimizeIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from "@/components/icons";
import { composeLut, parseCube } from "../../scripts/grade/color.mjs";
import { Viewer } from "../../scripts/grade/ui/viewer.mjs";
import type { ArchivedClip, ArchivedDay, ArchivedSettings } from "@/lib/publisher/archive-tab";
import {
  archivedClip,
  type ClipSource,
  clipNumber,
  clock,
  type Cue,
  cloudSource,
  cueAt,
  defaultLook,
  filmLabel,
  fileSize,
  fileUrl,
  GRADE_APP,
  gradeText,
  type Look,
  MAC_PATIENCE,
  type MacClip,
  type Missed,
  macSource,
  macUrl,
  nameTime,
  ownGrade,
  PROFILES,
  parseVtt,
  placesOf,
  unplayable,
  withMac,
  writeFootageView,
} from "@/lib/publisher/archive-view";
import { dayLabel } from "@/lib/publisher/dates";
import { type LedgerClip, thumbUrl } from "@/lib/publisher/ledger";
import PublisherFinder from "./PublisherFinder";
import "@/styles/publisher-archive.css";

interface Props {
  /** The clip, by its name without the extension, as the ledger keys it. */
  stem: string;
  /** The shoot day the cloud files it under, or "" when it isn't known. */
  day: string;
  record: LedgerClip | undefined;
  /** The films it's in, by their folders' names, each opening its page (`onFilm`). */
  films?: string[];
  onFilm?: (name: string) => void;
  /** How far its graded copy is going up to YouTube, in percent, while it is. */
  uploading?: number | null;
  /** Said of its copy on the camera while the camera isn't plugged in: as of when it last was. */
  cameraNote?: string;
  request: (path: string) => Promise<any>;
  onClose: () => void;
  /** Opens the clip in the Grade tab by its file's name, whose cloud list brings it to the Mac. */
  onGrade: (file: string) => void;
  /** The clips before and after it in the footage grid, by the ledger's keys, and stepping to one. */
  previous?: string | null;
  next?: string | null;
  onStep?: (clip: string, way: Step) => void;
  /** The way it was stepped to, whose button has the focus as it opens. */
  arrived?: Step | null;
}
export type Step = "previous" | "next";

/** Why a clip can't be opened in the grade app or shown in Finder. */
const NOT_HERE = "Its original isn't on the camera or the Mac";

/** A click the page takes itself: one that a modifier or another button would send to a new tab or window. */
const plainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** Whether a copy is in a place: a tick or a dash, said in words to a screen reader. */
function Has({ value, title }: { value: boolean; title?: string }) {
  return (
    <span className="publisher-archive-has" data-has={value || undefined} title={value ? title : undefined}>
      {value ? <CheckIcon size={15} /> : <MinusIcon size={15} />}
      <span className="publisher-hidden">{value ? "Yes" : "No"}</span>
    </span>
  );
}

type Video = NonNullable<LedgerClip["graded"]>["youtube"];
/** Its video on YouTube: how far it is while it goes up; else a link to it, which says so when it's an earlier grade's. */
function OnYouTube({ video, uploading }: { video: Video; uploading: number | null }) {
  if (uploading !== null) return <span>Uploading {uploading}%</span>;
  if (!video) return <Has value={false} />;
  return (
    <a
      href={`https://youtu.be/${video.video}`}
      target="_blank"
      rel="noreferrer"
      data-old={!video.current || undefined}
      title={video.current ? undefined : "Its video is of an earlier grade"}
    >
      {video.current ? "Watch" : "Earlier grade"}
      <ArrowUpRightIcon size={13} />
    </a>
  );
}

/** The films a clip is in, each by its number and name, opening its page; a click with a modifier opens a new tab. */
function Films({ names, onOpen }: { names: string[]; onOpen?: (name: string) => void }) {
  return (
    <>
      {[...names].sort().map((name, i) => (
        <Fragment key={name}>
          {i ? ", " : null}
          <a
            href={writeFootageView({ clip: null, day: null, project: name })}
            onClick={(event) => {
              if (!onOpen || !plainClick(event)) return;
              event.preventDefault();
              onOpen(name);
            }}
          >
            {filmLabel(name)}
          </a>
        </Fragment>
      ))}
    </>
  );
}

type LookChoice = "log" | "default" | "grade";
/** What each look gives way to, in order, when a clip can't have it. */
const FALLBACK: Record<LookChoice, LookChoice[]> = {
  log: ["log"],
  default: ["default", "log"],
  grade: ["grade", "default", "log"],
};
const LOOK_KEY = "publisher.archiveLook";
const LOOKS: { id: LookChoice; name: string }[] = [
  { id: "log", name: "Log" },
  { id: "default", name: "Default look" },
  { id: "grade", name: "Its grade" },
];

/* Read once a page: the settings backup, and its files (grades, export records, looks) and transcripts, by address. */
let settingsRead: Promise<ArchivedSettings> | null = null;
const filesRead = new Map<string, Promise<any>>();
function readSettings(request: Props["request"]) {
  settingsRead ??= request("archive/settings").catch((error) => {
    settingsRead = null;
    throw error;
  });
  return settingsRead;
}
function readFile(url: string, parse: (response: Response) => Promise<unknown>) {
  if (!filesRead.has(url))
    filesRead.set(
      url,
      fetch(url)
        .then((response) => {
          if (!response.ok)
            throw new Error(`${url.startsWith(GRADE_APP) ? "The Mac" : "The archive"} answered ${response.status}`);
          return parse(response);
        })
        .catch((error) => {
          filesRead.delete(url);
          throw error;
        }),
    );
  return filesRead.get(url) as Promise<any>;
}
const readCube = (sha256: string, name: string) =>
  readFile(fileUrl(sha256, name), async (response) => parseCube(await response.text())) as Promise<
    ReturnType<typeof parseCube>
  >;

/**
 * What the grade app on the Mac says of a clip: what it is, or that it hasn't it ("gone"), or nothing ("away": this
 * isn't the Mac, the app isn't running, or this browser isn't allowed to reach it).
 */
async function askMac(stem: string): Promise<MacClip | "away" | "gone"> {
  try {
    const response = await fetch(macUrl(stem), { signal: AbortSignal.timeout(MAC_PATIENCE) });
    if (response.status === 404) return "gone";
    if (!response.ok) return "away";
    const clip = (await response.json()) as MacClip;
    return typeof clip?.name === "string" ? clip : "away";
  } catch {
    return "away";
  }
}
/** The clip as its shoot day's listing in the cloud has it, or that it hasn't it, or that the listing couldn't be read. */
async function askCloud(
  request: Props["request"],
  day: string,
  stem: string,
): Promise<ArchivedClip | "gone" | "unread"> {
  if (!day) return "gone";
  try {
    const listing = (await request(`archive/days/${day}`)) as ArchivedDay;
    return archivedClip(listing.clips, stem) ?? "gone";
  } catch {
    return "unread";
  }
}

/** The camera's 10-bit HEVC, which Safari and Chrome or Edge on a Mac decode in hardware, and Firefox doesn't. */
function playsHevc(file: string) {
  if (!/\.(mp4|mov)$/i.test(file)) return true;
  const video = document.createElement("video");
  return ['video/mp4; codecs="hvc1.2.4.L153.B0"', 'video/mp4; codecs="hev1.2.4.L153.B0"'].some(
    (type) => video.canPlayType(type) !== "",
  );
}

const signed = (value: number, digits = 1) => `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;
/** A grade in words: "Velvia, +0.3 stops, 5200 K, saturation 1.20". */
function gradeWords(name: string, grade: Record<string, any>) {
  const parts = [name];
  if (grade.exposure) parts.push(`${signed(grade.exposure)} stops`);
  if (grade.kelvin) parts.push(`${Math.round(grade.kelvin)} K`);
  if (grade.tint) parts.push(`tint ${signed(grade.tint, 0)}`);
  if (grade.contrast !== 1) parts.push(`contrast ${grade.contrast.toFixed(2)}`);
  if (grade.saturation !== 1) parts.push(`saturation ${grade.saturation.toFixed(2)}`);
  return parts.join(", ");
}

/**
 * A clip's player. It streams the original from the nearest place that has it: from the grade app, for a clip on the Mac
 * or the camera's card, while this browser can reach it (free, and at once); else from Cloudflare, found in its shoot
 * day's listing. It plays as it opens, with its transcript beside it and as captions, and a Look: as shot, the default
 * look, or its own grade, applied live on this browser's GPU from the small LUTs the grade app backs up, the way its own
 * preview does. Beside it is all the footage grid knows of it: its file, size, length, profile and grade, its films, and
 * where its copies are; Open in Grade (or Bring to Mac) and Open in Finder; and, opened from the grid, the clips either
 * side of it, by their buttons or the arrow keys.
 */
export default function PublisherArchivePlayer({
  stem,
  day,
  record,
  films = [],
  onFilm,
  uploading = null,
  cameraNote,
  request,
  onClose,
  onGrade,
  previous = null,
  next = null,
  onStep,
  arrived = null,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const steps = useRef<Record<Step, HTMLButtonElement | null>>({ previous: null, next: null });
  const screen = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const track = useRef<HTMLTrackElement>(null);
  const lines = useRef<HTMLOListElement>(null);
  const viewer = useRef<InstanceType<typeof Viewer> | null>(null);
  const [webgl, setWebgl] = useState(true);
  const [hevc, setHevc] = useState(true);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [failure, setFailure] = useState("");
  const [playing, setPlaying] = useState(false);
  const [framed, setFramed] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(record?.duration ?? 0);
  const [muted, setMuted] = useState(false);
  const [captions, setCaptions] = useState(true);
  const [full, setFull] = useState(false);
  // Where watching starts: a transcript line picked before it began.
  const [startAt, setStartAt] = useState(0);
  const [cues, setCues] = useState<Cue[] | null>(null);
  const [cuesError, setCuesError] = useState<string | null>(null);
  const [settings, setSettings] = useState<ArchivedSettings | null>(null);
  const [grades, setGrades] = useState<Record<string, Record<string, unknown>> | null>(null);
  const [exportsRead, setExportsRead] = useState<Record<string, { cameraKelvin?: number | null }> | null>(null);
  const [look, setLook] = useState<LookChoice>(() => {
    try {
      const saved = localStorage.getItem(LOOK_KEY);
      return LOOKS.some((option) => option.id === saved) ? (saved as LookChoice) : "grade";
    } catch {
      return "grade";
    }
  });
  const [lookNote, setLookNote] = useState<{ text: string; problem?: boolean }>({ text: "" });
  // Where it plays from (its file, and its transcript there), what the grade app says of it when it's there, or why it
  // couldn't be found anywhere it was looked for.
  const [source, setSource] = useState<ClipSource | null>(null);
  const [macClip, setMacClip] = useState<MacClip | null>(null);
  const [missing, setMissing] = useState<{ why: string; again: boolean } | null>(null);
  const [lookups, setLookups] = useState(0);
  const profile = macClip?.profile ?? record?.profile ?? null;
  const file = source?.file ?? record?.name ?? stem;

  // Shown before it's first drawn, so stepping to the next clip, which takes this one's place, never shows the page
  // between them; the step's button keeps the focus, or the other where there's no further to go.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it opens
  useLayoutEffect(() => {
    dialog.current?.showModal();
    if (arrived) {
      const other: Step = arrived === "next" ? "previous" : "next";
      const button = [steps.current[arrived], steps.current[other]].find((one) => one && !one.disabled);
      button?.focus();
    }
  }, []);
  useEffect(() => {
    const element = video.current;
    try {
      viewer.current = new Viewer(canvas.current);
      viewer.current.setMode(1);
      viewer.current.attach(element);
    } catch {
      setWebgl(false);
    }
    const fullscreen = () => setFull(document.fullscreenElement === screen.current);
    document.addEventListener("fullscreenchange", fullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", fullscreen);
      // Stop reading the clip at once: every byte read from the archive is paid for.
      if (element) {
        element.pause();
        element.removeAttribute("src");
        element.load();
      }
      if (viewer.current) {
        viewer.current.video = null;
        viewer.current.gl.getExtension("WEBGL_lose_context")?.loseContext();
      }
    };
  }, []);

  // Where the original is, nearest first: the grade app, when the ledger has it on the Mac or the card; then its day's
  // listing in the cloud, which the Worker keeps a few minutes, with its hash and its transcript's. The ledger as it was
  // on opening decides where to look: a new read of it every 30 seconds doesn't look again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new lookup is the trigger to read again
  useEffect(() => {
    let active = true;
    const places = placesOf(record, day);
    (async () => {
      const missed: Missed = {};
      if (places.mac) {
        const found = await askMac(stem);
        if (!active) return;
        if (typeof found === "object") {
          setMacClip(found);
          setSource(macSource(stem, found));
          return;
        }
        missed.mac = found;
      }
      if (places.cloud) {
        const found = await askCloud(request, day, stem);
        if (!active) return;
        if (typeof found === "object") {
          setSource(cloudSource(found, day));
          return;
        }
        missed.cloud = found;
      }
      setMissing(unplayable(record, missed));
    })();
    return () => {
      active = false;
    };
  }, [request, day, stem, lookups]);
  // It plays as it's found, as a preview does. A browser that can't play HEVC says so instead, and reads nothing.
  useEffect(() => {
    if (!source) return;
    const plays = playsHevc(source.file);
    setHevc(plays);
    if (plays) watch();
  }, [source]);

  // The transcript, as filed beside the clip where it plays from.
  useEffect(() => {
    if (!source?.vtt) return;
    let active = true;
    readFile(source.vtt, async (response) => parseVtt(await response.text()))
      .then((read: Cue[]) => active && setCues(read))
      .catch((error: Error) => active && setCuesError(error.message));
    return () => {
      active = false;
    };
  }, [source]);
  // The captions track shows through the player's own line, over the picture whichever look it has.
  useEffect(() => {
    const text = track.current?.track;
    if (text) text.mode = "hidden";
  });

  // The settings backup: the clip's grade, its export record, and the looks.
  useEffect(() => {
    let active = true;
    readSettings(request)
      .then(async (read) => {
        if (!active) return;
        setSettings(read);
        const clipsOf = async (path: string) => {
          const file = read.files[path];
          if (!file) return {};
          const data = await readFile(fileUrl(file.sha256, path), (response) => response.json());
          return (data?.clips ?? {}) as Record<string, any>;
        };
        const [gradesRead, recordsRead] = await Promise.all([clipsOf("grades.json"), clipsOf("exports.json")]);
        if (!active) return;
        setGrades(gradesRead);
        setExportsRead(recordsRead);
      })
      .catch(
        (error: Error) => active && setLookNote({ text: `Couldn't read the looks: ${error.message}`, problem: true }),
      );
    return () => {
      active = false;
    };
  }, [request]);

  const noWebgl: Look = { ok: false, why: "This browser has no WebGL2" };
  const known = withMac(grades, exportsRead, macClip);
  const available: Record<LookChoice, Look> = {
    log: { ok: true, path: null, grade: null, shotK: null, name: "log" },
    default: webgl ? defaultLook(profile, settings) : noWebgl,
    grade: webgl ? ownGrade(file, profile, settings, known.grades, known.records) : noWebgl,
  };
  // A look that can't be shown for this clip gives way to the next: its grade to the default look, that to the clip as
  // shot. It says why.
  const shown = FALLBACK[look].find((id) => available[id].ok) ?? "log";
  const chosen = available[shown];
  const wanted = available[look];
  const why = wanted.ok ? null : wanted.why;
  const lutKey = chosen.ok ? `${chosen.path}\n${JSON.stringify(chosen.grade)}\n${chosen.shotK}` : "";
  // The look, as a LUT on the GPU: the default look's as backed up, or its grade composed over its look's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: lutKey stands for what the look is made of
  useEffect(() => {
    const gpu = viewer.current;
    const profileName = profile ? PROFILES[profile] : "its profile";
    if (!gpu || shown === "log") {
      gpu?.setMode(1);
      setLookNote({ text: why ?? `As shot, in ${profileName}: flat until it's graded.` });
      return;
    }
    if (!chosen.ok) return;
    let active = true;
    setLookNote({ text: "Loading the look…" });
    (async () => {
      const file = chosen.path ? settings?.files[chosen.path] : null;
      const base =
        file && chosen.path ? await readCube(file.sha256, chosen.path.split("/").pop() ?? "look.cube") : null;
      if (!active) return;
      const name = base?.title?.split(" · ")[0] || (chosen.name === "none" ? "As shot" : chosen.name);
      if (shown === "default" && base) {
        gpu.setLut(base.size, base.data);
        // Shown in place of its grade, it says why.
        const instead = why ? `${why}, so the default look: ` : "";
        setLookNote({ text: `${instead}${profileName} through ${name}, live on this browser's GPU.` });
      } else {
        const size = 33;
        gpu.setLut(size, composeLut({ profile, grade: chosen.grade, shotK: chosen.shotK, base, size }));
        setLookNote({ text: `Its grade: ${gradeWords(name, chosen.grade ?? {})}.` });
      }
      gpu.setMode(0);
    })().catch(
      (error: Error) => active && setLookNote({ text: `Couldn't load the look: ${error.message}`, problem: true }),
    );
    return () => {
      active = false;
    };
  }, [shown, lutKey, why, settings, profile]);

  function choose(next: LookChoice) {
    setLook(next);
    try {
      localStorage.setItem(LOOK_KEY, next);
    } catch {}
  }

  function watch() {
    const element = video.current;
    if (!element || !source) return;
    setState("loading");
    setFailure("");
    element.src = `${source.video}${startAt ? `#t=${startAt}` : ""}`;
    // A browser that won't start it with sound starts it muted, and Unmute gives the sound back.
    element.play().catch((error: Error) => {
      if (error.name !== "NotAllowedError") return;
      element.muted = true;
      element.play().catch(() => {});
    });
  }
  function failed() {
    const code = video.current?.error?.code;
    // A source the browser can't play, or can't decode, is the browser's; anything else, where it's read from or the
    // network.
    if (code !== 3 && code !== 4)
      setFailure(`Couldn't read it from ${source?.from === "mac" ? "the Mac" : "the archive"}.`);
    else if (hevc) setFailure("This browser couldn't decode it.");
    else setFailure("This browser can't play HEVC, which the camera records.");
    setState("failed");
  }
  /** Goes to `at`, playing from there when asked; before watching, it's where watching starts. */
  function seek(at: number, play = false) {
    const element = video.current;
    if ((state === "ready" || state === "loading") && element) {
      element.currentTime = at;
      if (play) void element.play().catch(() => {});
    } else setStartAt(at);
  }

  const now = state === "idle" || state === "failed" ? startAt : time;
  const active = cues ? cueAt(cues, now) : -1;
  // The line being said stays in view in the transcript, which scrolls by itself, never the page.
  useEffect(() => {
    const list = lines.current;
    const item = list?.children[active] as HTMLElement | undefined;
    if (!list || !item) return;
    const top = item.offsetTop;
    if (top < list.scrollTop || top + item.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = Math.max(0, top - list.clientHeight / 3);
  }, [active]);

  const when = record?.recorded ?? macClip?.recorded;
  const recorded = when ? when.slice(11, 19) : nameTime(file);
  const shotOn = day || source?.day;
  const size = record?.size ?? source?.size;
  const here = Boolean(source?.from === "mac" || record?.original.mac || record?.original.camera);
  // Not here, it's brought to the Mac from the cloud; a clip with no copy left anywhere can be neither.
  const bring = !here && (record ? record.original.cloudflare : true);
  const ready = state === "ready";
  /** Arrows step to the clip before or after, unless they're moving something else: the position, a field. */
  function stepByKey(event: KeyboardEvent) {
    const way = ({ ArrowLeft: "previous", ArrowRight: "next" } as Record<string, Step>)[event.key];
    const to = way === "previous" ? previous : next;
    if (!way || !to || !onStep || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if ((event.target as HTMLElement).closest("input, textarea, select") || document.fullscreenElement) return;
    event.preventDefault();
    onStep(to, way);
  }
  // What keeps it from playing, when something does: it isn't found, it failed, or this browser can't play HEVC.
  let held: string | null = null;
  let retry: (() => void) | null = watch;
  let watchLabel = state === "failed" ? "Try again" : "Try anyway";
  if (startAt) watchLabel += ` from ${clock(startAt)}`;
  if (missing) {
    held = missing.why;
    watchLabel = "Try again";
    retry = missing.again
      ? () => {
          setMissing(null);
          setLookups((n) => n + 1);
        }
      : null;
  } else if (state === "failed") held = failure;
  else if (state === "idle" && source && !hevc)
    held = `This browser can't play HEVC, which the camera records. Safari, or Chrome or Edge on a Mac, plays it${
      source.from === "cloud" ? "; or bring it to the Mac" : ""
    }.`;
  let transcriptNote = "Reading…";
  if (missing) transcriptNote = missing.again ? "Couldn't read it." : "No transcript is filed for it.";
  else if (source && !source.vtt) transcriptNote = "No transcript is filed for it.";
  else if (cuesError) transcriptNote = `Couldn't read it: ${cuesError}`;
  else if (cues) transcriptNote = "Nobody speaks in it.";

  return (
    <dialog
      ref={dialog}
      className="publisher-archive-player"
      aria-labelledby="publisher-archive-player-title"
      onClose={onClose}
      onKeyDown={stepByKey}
    >
      <div className="publisher-archive-player-head">
        <h2 id="publisher-archive-player-title">
          Clip {clipNumber(file)}
          <small>
            {shotOn ? dayLabel(shotOn, { weekday: true }) : "Date unknown"}
            {recorded ? `, ${recorded}` : ""}
          </small>
        </h2>
        {onStep && (
          <>
            <Button
              ref={(button) => {
                steps.current.previous = button;
              }}
              variant="ghost"
              size="sm"
              className="publisher-archive-step"
              aria-label="Previous clip"
              title="Previous clip (←)"
              disabled={!previous}
              onClick={() => previous && onStep(previous, "previous")}
            >
              <ChevronLeftIcon size={18} />
            </Button>
            <Button
              ref={(button) => {
                steps.current.next = button;
              }}
              variant="ghost"
              size="sm"
              className="publisher-archive-step"
              aria-label="Next clip"
              title="Next clip (→)"
              disabled={!next}
              onClick={() => next && onStep(next, "next")}
            >
              <ChevronRightIcon size={18} />
            </Button>
          </>
        )}
        <Button variant="ghost" size="sm" aria-label="Close" onClick={() => dialog.current?.close()}>
          <CloseIcon size={16} />
        </Button>
      </div>
      <div className="publisher-archive-player-body">
        <div className="publisher-archive-watch">
          <div ref={screen} className="publisher-archive-screen">
            <div className="publisher-archive-stage">
              {record?.thumb && !framed && <img src={thumbUrl(stem, record.thumb)} alt="" />}
              <canvas ref={canvas} hidden={!webgl} aria-label="Picture" />
              {/* Read with CORS, so the GPU may draw it when it comes from the grade app on the Mac. */}
              {/* biome-ignore lint/a11y/useMediaCaption: its transcript is its captions track, when one is filed */}
              <video
                ref={video}
                className={webgl ? undefined : "shown"}
                crossOrigin="anonymous"
                preload="none"
                playsInline
                onLoadedMetadata={(event) => setDuration(event.currentTarget.duration || duration)}
                onLoadedData={() => setFramed(true)}
                onPlaying={() => {
                  setState("ready");
                  setFramed(true);
                }}
                onCanPlay={() => setState((now) => (now === "loading" ? "ready" : now))}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
                onVolumeChange={(event) => setMuted(event.currentTarget.muted)}
                onError={() => state !== "idle" && failed()}
              >
                {source?.vtt && <track ref={track} kind="captions" label="Transcript" src={source.vtt} default />}
              </video>
              {/* A line of its own for each line said, so one never slides into the next's place. */}
              {captions && active >= 0 && cues && ready && (
                <p key={active} className="publisher-archive-caption">
                  {cues[active].text}
                </p>
              )}
              {!ready && (
                <div className="publisher-archive-overlay">
                  {/* Each line in its place: one said instead of another takes its place, not slides from it. */}
                  {held === null ? (
                    <p key="loading">Loading…</p>
                  ) : (
                    <>
                      <p key={held}>{held}</p>
                      {retry && (
                        <button type="button" className="publisher-raw" onClick={retry}>
                          <PlayIcon size={16} />
                          {watchLabel}
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="publisher-archive-controls">
              <button
                type="button"
                className="publisher-raw"
                aria-label={playing ? "Pause" : "Play"}
                disabled={!ready}
                onClick={() => (playing ? video.current?.pause() : void video.current?.play().catch(() => {}))}
              >
                {playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
              </button>
              <input
                type="range"
                aria-label="Position"
                min={0}
                max={duration || 1}
                step={0.01}
                value={Math.min(now, duration || 1)}
                disabled={!ready}
                onChange={(event) => seek(Number(event.currentTarget.value))}
              />
              <span className="publisher-archive-time">
                {clock(now)} / {clock(duration)}
              </span>
              <button
                type="button"
                className="publisher-raw"
                aria-pressed={captions}
                aria-label="Captions"
                disabled={!cues?.length}
                onClick={() => setCaptions((on) => !on)}
              >
                CC
              </button>
              <button
                type="button"
                className="publisher-raw"
                aria-label={muted ? "Unmute" : "Mute"}
                disabled={!ready}
                onClick={() => {
                  if (video.current) video.current.muted = !video.current.muted;
                }}
              >
                {muted ? <VolumeMuteIcon size={16} /> : <VolumeIcon size={16} />}
              </button>
              <button
                type="button"
                className="publisher-raw"
                aria-label={full ? "Leave full screen" : "Full screen"}
                onClick={() =>
                  full
                    ? void document.exitFullscreen().catch(() => {})
                    : void screen.current?.requestFullscreen().catch(() => {})
                }
              >
                {full ? <MinimizeIcon size={16} /> : <MaximizeIcon size={16} />}
              </button>
            </div>
          </div>
          <fieldset className="publisher-archive-looks">
            <legend>Look</legend>
            <div role="group" aria-label="Look">
              {LOOKS.map((option) => {
                const can = available[option.id];
                return (
                  <Button
                    key={option.id}
                    size="sm"
                    variant={shown === option.id ? "primary" : "secondary"}
                    aria-pressed={shown === option.id}
                    disabled={!can.ok}
                    title={can.ok ? undefined : can.why}
                    onClick={() => choose(option.id)}
                  >
                    {option.name}
                  </Button>
                );
              })}
            </div>
            <p className="publisher-note" data-problem={lookNote.problem || undefined}>
              {lookNote.text}
            </p>
          </fieldset>
        </div>
        <div className="publisher-archive-side">
          <section className="publisher-archive-about" aria-label="Details">
            <div className="publisher-archive-actions">
              <Button
                variant="secondary"
                size="sm"
                className="publisher-archive-bring"
                disabled={!here && !bring}
                title={here || bring ? undefined : NOT_HERE}
                onClick={() => onGrade(file)}
              >
                {bring ? "Bring to Mac" : "Open in Grade"}
              </Button>
              <PublisherFinder stem={stem} labelled disabled={!here} why={NOT_HERE} />
            </div>
            <dl className="publisher-archive-details">
              <div>
                <dt>File</dt>
                <dd>{file}</dd>
              </div>
              <div>
                <dt>Size</dt>
                <dd>{size ? fileSize(size) : "—"}</dd>
              </div>
              <div>
                <dt>Length</dt>
                <dd>{duration ? clock(duration) : "—"}</dd>
              </div>
              <div>
                <dt>Profile</dt>
                <dd>{profile ? PROFILES[profile] : "—"}</dd>
              </div>
              <div>
                <dt>Grade</dt>
                <dd>{record ? gradeText(record) : "—"}</dd>
              </div>
              <div>
                <dt>Films</dt>
                <dd
                  className="publisher-archive-films"
                  title={films.length > 1 ? [...films].sort().map(filmLabel).join(", ") : undefined}
                >
                  {films.length ? <Films names={films} onOpen={onFilm} /> : "None"}
                </dd>
              </div>
            </dl>
            {/* Where its original is, and its video, as the ledger last said. */}
            {record && (
              <dl className="publisher-archive-details publisher-archive-places">
                <div>
                  <dt>Camera</dt>
                  <dd>
                    <Has value={record.original.camera} title={cameraNote} />
                  </dd>
                </div>
                <div>
                  <dt>Mac</dt>
                  <dd>
                    <Has value={record.original.mac} />
                  </dd>
                </div>
                <div>
                  <dt>Cloud</dt>
                  <dd>
                    <Has value={record.original.cloudflare} />
                  </dd>
                </div>
                <div>
                  <dt>YouTube</dt>
                  <dd>
                    <OnYouTube video={record.graded?.youtube ?? null} uploading={uploading} />
                  </dd>
                </div>
              </dl>
            )}
          </section>
          <aside className="publisher-archive-transcript" aria-label="Transcript">
            <h3>Transcript</h3>
            {cues?.length ? (
              <ol ref={lines}>
                {cues.map((cue, i) => (
                  <li key={`${cue.start}-${i}`}>
                    <button
                      type="button"
                      className="publisher-raw"
                      aria-current={i === active || undefined}
                      onClick={() => seek(cue.start, true)}
                    >
                      <time>{clock(cue.start)}</time>
                      <span>{cue.text}</span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="publisher-note">{transcriptNote}</p>
            )}
          </aside>
        </div>
      </div>
    </dialog>
  );
}
