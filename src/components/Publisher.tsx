import PublisherAnalytics from "./PublisherAnalytics";
import PublisherSite from "./PublisherSite";
import PublisherFootage from "./PublisherFootage";
import PublisherGrade from "./PublisherGrade";
import PublisherCalendar from "./PublisherCalendar";
import { exifDateTime } from "@/lib/publisher/photo-date";
import PublisherHistory from "./PublisherHistory";
import PublisherPipeline from "./PublisherPipeline";
import PlatformIcon from "./PlatformIcon";
import { ThemeToggle } from "@/components/ThemeToggle";
import { CloseIcon, ImageIcon, VideoIcon } from "@/components/icons";
import { Accordion } from "@/components/arc/accordion/accordion";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { Input } from "@/components/arc/input/input";
import { Progress } from "@/components/arc/progress/progress";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Select } from "@/components/arc/select/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/arc/tabs/tabs";
import { Textarea } from "@/components/arc/textarea/textarea";
import Toast from "@/components/arc/toast/toast";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import PublisherConnections, { type Connection } from "./PublisherConnections";
import PublisherChinese from "./PublisherChinese";
import PublisherCover, { type Cover } from "./PublisherCover";
import PublisherSteady from "./PublisherSteady";
import MediaButton from "./MediaButton";
import {
  defaultPreferences,
  MAX_PHOTOS,
  MAX_PRESETS,
  parsePreferences,
  platforms,
  needsTitle as titleFor,
  platformNames,
  postFormat,
  postKind,
  publicOnly,
  reframesToShort,
  STORAGE_KEY,
  support,
  unsupported,
  videoFormat,
  type VideoShape,
  type Preferences,
  type Preset,
  type Account,
  type Platform,
  type PostKind,
} from "@/lib/publisher/presets";
import "@/components/arc/foundation.css";
import "@/styles/publisher-arc.css";
import "@/styles/publisher.css";
import type { Draft } from "@/lib/publisher/drafts";
import { describeProgress, readWithProgress } from "@/lib/publisher/download";
import { frameAt } from "@/lib/publisher/frame";
import { coverPlatforms, locationPlatforms, MAX_LOCATION, validatePost, validId } from "@/lib/publisher/server";
import { pieceLabel, stageNames, stages, type Content } from "@/lib/publisher/content";
import { parseTags, problem, renderVariant, usage, type Variant } from "@/lib/publisher/variants";
import {
  type PipelineView,
  readPath,
  readPipelineView,
  tabPath,
  type Tab,
  writePipelineView,
} from "@/lib/publisher/route";
import { readFootageView, writeFootageView } from "@/lib/publisher/archive-view";
import type { SignInProblem } from "@/lib/publisher/sign-in";
import { tabTitle } from "@/lib/publisher/title";
import {
  defaultSchedule,
  localInput,
  nextSlot,
  parseSchedule,
  parseTimes,
  SCHEDULE_KEY,
  slotOnDay,
  type Schedule,
  validTimeZone,
} from "@/lib/publisher/schedule";
import { saveThumbnail, thumbnailOf } from "@/lib/publisher/thumbnail";

async function api(path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(`/api/publisher/${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}
const DRAFT_KEY = "publisher.draft";
/**
 * The composer's text as this tab keeps it, so a reload keeps what was typed. For an open draft it also names the
 * draft and says whether it has edits the draft hasn't saved yet; opening that draft again puts them back.
 */
interface StoredText {
  title?: string;
  caption?: string;
  alt?: string;
  tags?: string;
  short?: string;
  zh?: { title?: string; text?: string; topics?: string; location?: string };
  location?: string;
  draft?: string;
  pending?: boolean;
}
/** How long the composer waits after the last edit before it saves the open draft. */
const AUTOSAVE_MS = 1000;
// Places tagged before, offered first in the location field.
const PLACES_KEY = "publisher.places";
/** Why a video attached with other media waits for the owner's word. */
const carouselRequired = "Choose Post as one carousel, or remove the other media.";
const unavailableFor: Record<PostKind, string> = {
  text: "text-only posts",
  photo: "these photos",
  video: "this video",
  mixed: "photos and videos together",
};
/** The limit a platform's version is over, or none. */
function limitPassed(platform: Platform, variant: Variant): number {
  return usage(platform, variant).find((item) => item.used > item.limit)?.limit ?? Number.POSITIVE_INFINITY;
}
/** How long a video's shape is waited for before the composer goes on without it. */
const SHAPE_WAIT_MS = 10_000;
/** Resolves undefined when this browser cannot read the file; the laptop checks it again. */
function videoShape(file: File): Promise<VideoShape | undefined> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    let timer: number | undefined;
    const done = (shape?: VideoShape) => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", read);
      URL.revokeObjectURL(url);
      resolve(shape);
    };
    video.preload = "metadata";
    // Chrome can read a file's container without its codec, or not know how long it is: that's no shape at all.
    video.onloadedmetadata = () =>
      done(
        video.videoWidth && video.videoHeight && Number.isFinite(video.duration)
          ? { seconds: video.duration, width: video.videoWidth, height: video.videoHeight }
          : undefined,
      );
    video.onerror = () => done();
    // A background tab defers media loading, and a video outside the page never gets it back once the tab is shown,
    // so a draft opened behind other tabs waited forever. Read the file once the tab is visible, and never for long.
    const read = () => {
      if (document.hidden || timer !== undefined) return;
      timer = window.setTimeout(done, SHAPE_WAIT_MS);
      video.src = url;
    };
    document.addEventListener("visibilitychange", read);
    read();
  });
}
/** What a message last said, so it keeps its words while it leaves. */
function useLast(text: string) {
  const last = useRef(text);
  if (text) last.current = text;
  return last.current;
}
/**
 * The messages at the bottom of the window, so they show beside whatever was just pressed. An error waits to be read;
 * good news needs no answer and steps aside by itself.
 */
function Messages({
  error,
  notice,
  onError,
  onNotice,
}: { error: string; notice: string; onError: () => void; onNotice: () => void }) {
  const lastError = useLast(error);
  const lastNotice = useLast(notice);
  // A notice that goes from under an error leaves its space until the error goes too, so a message never moves while
  // it's read.
  const noticeBox = useRef<HTMLDivElement>(null);
  const space = useRef(0);
  const under = useRef(false);
  if (notice) under.current = true;
  else if (!error) under.current = false;
  useLayoutEffect(() => {
    if (notice && noticeBox.current) space.current = noticeBox.current.offsetHeight;
  });
  return (
    <div className="publisher-toasts">
      {/* One that's leaving is no longer said. */}
      <div
        ref={noticeBox}
        aria-hidden={!notice || undefined}
        style={{ minHeight: !notice && error && under.current ? space.current : undefined }}
      >
        <Toast title={lastNotice} open={Boolean(notice)} duration={0} onOpenChange={(open) => !open && onNotice()} />
      </div>
      <div aria-hidden={!error || undefined}>
        <Alert tone="danger" title={lastError} open={Boolean(error)} onDismiss={onError} />
      </div>
    </div>
  );
}
/** The tabs, in the order they're shown. */
const tabNames: [Tab, string][] = [
  ["compose", "Compose"],
  ["pipeline", "Pipeline"],
  ["calendar", "Calendar"],
  ["analytics", "Analytics"],
  ["site", "Site"],
  ["footage", "Footage"],
  ["grade", "Grade"],
  ["accounts", "Accounts"],
];
/** The Pipeline field's choice for a post that's no piece of it: a select's value can't be empty. */
const NO_PIECE = "none";
type Access = "loading" | "owner" | "signin";
const signInProblems: Record<SignInProblem, string> = {
  cancelled: "Sign-in was cancelled.",
  denied: "This space belongs to kualta.",
  expired: "That took too long. Sign in again.",
  failed: "Sign-in isn't available right now. Try again in a moment.",
};
/** What the page already knows from rendering on the server; without it the composer asks from the browser. */
interface Props {
  initialAccess?: Access;
  /** Why the sign-in that just came back ended without one, as the address says it. */
  signInProblem?: SignInProblem | null;
  /** `signedOut`: connected browser accounts whose profile on the laptop has lost its sign-in. */
  initialHelper?: { online: boolean; platforms: Account[]; signedOut?: Account[] };
  /** The tab and query the server rendered, from the address; the browser reads them itself. */
  initialTab?: Tab;
  initialSearch?: string;
}
type Address = { pathname: string; search: string };
const laptopLabels = ["Laptop connected", "Laptop offline"];
/** The widest things the counter and the Publish button say. */
const counts = ["0000 / 2200 · Instagram", "0000 / 1024 · Farcaster", "0000 / 280 · X / Twitter"];
const publishLabels = [
  "Publish to 9 places",
  "Schedule for 9 places",
  "Retry queue request",
  "Loading video… 100%",
  "Queue post",
];
const currentAddress = (): Address => ({ pathname: location.pathname, search: location.search });
export default function Publisher({
  initialAccess = "loading",
  signInProblem,
  initialHelper,
  initialTab = "compose",
  initialSearch = "",
}: Props) {
  // The address says which tab is open and, in Analytics, what it shows; Back and Forward move between them.
  const [address, setAddress] = useState<Address>(() =>
    typeof window === "undefined" ? { pathname: tabPath("", initialTab), search: initialSearch } : currentAddress(),
  );
  const { base, tab } = readPath(address.pathname);
  // How tall the page has to stay to be scrolled where it was when the open tab was chosen.
  const [floor, setFloor] = useState(0);
  // Where each tab was left, so switching back returns to it.
  const tabSearch = useRef<Partial<Record<Tab, string>>>({});
  useEffect(() => {
    const sync = () => setAddress(currentAddress());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  // The percentage of what's going up in each tab, which leads the title while that tab is open.
  const [footagePercent, setFootagePercent] = useState<number | null>(null);
  const [gradePercent, setGradePercent] = useState<number | null>(null);
  const percents: Partial<Record<Tab, number | null>> = { footage: footagePercent, grade: gradePercent };
  const pageTitle = tabTitle(tab, percents[tab]);
  useEffect(() => {
    document.title = pageTitle;
  }, [pageTitle]);
  function navigate(pathname: string, search: string, replace = false) {
    if (pathname === location.pathname && search === location.search) return;
    window.history[replace ? "replaceState" : "pushState"](null, "", pathname + search);
    setAddress(currentAddress());
  }
  /** Keeps the page as tall as it is, so something shorter coming in doesn't pull the tabs out from under the pointer. */
  function hold(held = true) {
    const tabsInView = (tabsBar.current?.getBoundingClientRect().bottom ?? 0) > 0;
    setFloor(held && window.scrollY > 0 && tabsInView ? window.scrollY + window.innerHeight : 0);
  }
  function openTab(next: Tab) {
    // By the address rather than what was last drawn: a press and the focus it brings both ask, in one frame.
    const open = readPath(location.pathname).tab;
    if (next === open) return;
    tabSearch.current[open] = location.search;
    // Grade goes back up to the top by itself.
    hold(next !== "grade");
    navigate(tabPath(base, next), tabSearch.current[next] ?? "");
  }
  // The Pipeline tab shows its board or its history. Each view draws the switch between them again, so the one coming
  // in takes the focus the switch had.
  const pipelineView = readPipelineView(address.pathname, address.search);
  const viewFocused = useRef(false);
  function showView(next: PipelineView) {
    if (next === pipelineView) return;
    viewFocused.current = Boolean(document.activeElement?.closest(".publisher-view-switch"));
    hold();
    navigate(tabPath(base, "pipeline"), writePipelineView(next));
  }
  // Old tabs' addresses show where those tabs went: Archive's the Footage tab, on the same clip, and History's the
  // Pipeline tab's History view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: navigate reads the address itself
  useEffect(() => {
    if (/\/archive\/?$/.test(location.pathname))
      navigate(tabPath(base, "footage"), writeFootageView(readFootageView(location.search)), true);
    if (/\/history\/?$/.test(location.pathname))
      navigate(tabPath(base, "pipeline"), writePipelineView("history"), true);
  }, []);
  // The clip the Footage tab last asked the Grade tab to open, and whether the grade app has been opened at all.
  const [gradeClip, setGradeClip] = useState<{ clip: string; n: number } | null>(null);
  const [gradeOpened, setGradeOpened] = useState(tab === "grade");
  // When the grade app asked for its offload in the Footage tab, which then opens at This Mac; forgotten on leaving it.
  const [macAsked, setMacAsked] = useState<number | null>(null);
  useEffect(() => {
    if (tab === "grade") setGradeOpened(true);
    if (tab !== "footage") setMacAsked(null);
  }, [tab]);
  const [access, setAccess] = useState<Access>(initialAccess);
  const [signingIn, setSigningIn] = useState(false);
  const tabsBar = useRef<HTMLElement>(null);
  // On a narrow phone the tabs scroll sideways inside their frame; the open one is in view from the start.
  useLayoutEffect(() => {
    const open = tabsBar.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    const frame = open?.closest('[role="tablist"]')?.parentElement;
    if (!open || !frame) return;
    const shown = frame.getBoundingClientRect();
    const trigger = open.getBoundingClientRect();
    frame.scrollLeft += Math.max(0, trigger.right - shown.right) + Math.min(0, trigger.left - shown.left);
  }, [tab, access]);
  // Arc's theme follows the site's, which lives in a class on the page.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const sync = () => root.setAttribute("data-theme", root.classList.contains("dark") ? "dark" : "light");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  const [preferences, setPreferences] = useState<Preferences>(defaultPreferences);
  const [ready, setReady] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [video, setVideo] = useState<VideoShape>();
  // The owner's answer to "Post as a Short"; until they give one, the preset decides.
  const [shortChoice, setShortChoice] = useState<boolean>();
  // A video goes in a carousel only when the owner says so for exactly these attachments.
  const [asCarousel, setAsCarousel] = useState(false);
  const [datesTaken, setDatesTaken] = useState<string[]>([]);
  const [readingDates, setReadingDates] = useState(false);
  const datesRead = useRef(new WeakSet<File>());
  const [previews, setPreviews] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [alt, setAlt] = useState("");
  const [alts, setAlts] = useState<string[]>([]);
  const [tagsText, setTagsText] = useState("");
  const [short, setShort] = useState("");
  const [zhTitle, setZhTitle] = useState("");
  const [zhText, setZhText] = useState("");
  const [zhTopicsText, setZhTopicsText] = useState("");
  // A version of the video made for Chinese audiences, which Xiaohongshu gets in place of the original.
  const [chineseVideo, setChineseVideo] = useState<File>();
  const [cover, setCover] = useState<Cover>();
  const [place, setPlace] = useState("");
  // Xiaohongshu's own name for the place, in Chinese.
  const [zhPlace, setZhPlace] = useState("");
  const [recentPlaces, setRecentPlaces] = useState<string[]>([]);
  // When the post goes out: now, at each platform's next free slot, or on a chosen day, at local times.
  const [when, setWhen] = useState<"now" | "next" | "day">("now");
  const [day, setDay] = useState("");
  // Times the owner set by hand, over the computed ones.
  const [ownTimes, setOwnTimes] = useState<Partial<Record<Platform, number>>>({});
  // Each platform's best times of day and the hours its posts keep apart.
  const [postingTimes, setPostingTimes] = useState<Schedule>(defaultSchedule);
  const [busyTimes, setBusyTimes] = useState<Record<string, number[]>>({});
  const chinesePreview = useMemo(() => chineseVideo && URL.createObjectURL(chineseVideo), [chineseVideo]);
  const [translating, setTranslating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // A draft in the address is on its way from the start, so its place is there from the first paint.
  const [openingDraft, setOpeningDraft] = useState(() => Boolean(new URLSearchParams(address.search).get("draft")));
  // Why it didn't open, kept where its video would have been until that's dismissed.
  const [draftProblem, setDraftProblem] = useState("");
  const [busy, setBusy] = useState(openingDraft);
  const [submitted, setSubmitted] = useState(false);
  const [token, setToken] = useState("");
  const [helperOnline, setHelperOnline] = useState(initialHelper?.online ?? false);
  const [connectedPlatforms, setConnectedPlatforms] = useState<Account[]>(initialHelper?.platforms ?? []);
  const [signedOut, setSignedOut] = useState<Account[]>(initialHelper?.signedOut ?? []);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [dragging, setDragging] = useState(false);
  const submission = useRef<{
    id: string;
    media: string[];
    zhVideo?: string;
    cover?: string;
    zhCover?: string;
    payload?: unknown;
  } | null>(null);
  // How far a draft's videos have come down, so a large one doesn't look like an empty page.
  const [draftLoad, setDraftLoad] = useState<{ video: number; videos: number; loaded: number; total?: number }>();
  // What an opening draft still has coming once its text is in place; it's a video post from the start.
  const [pendingDraft, setPendingDraft] = useState<{ zhVideo: boolean; cover: boolean }>();
  // The draft in the composer, which the drafts list marks rather than offers, and a nudge to list them again.
  const [openDraftId, setOpenDraftId] = useState<string | null>(null);
  const [draftsVersion, setDraftsVersion] = useState(0);
  const [postsVersion, setPostsVersion] = useState(0);
  // The Pipeline piece this post is, from the composer's address or its draft; queueing the post moves it to Posted.
  const [contentId, setContentId] = useState<string | null>(() => {
    if (typeof window === "undefined" || readPath(location.pathname).tab !== "compose") return null;
    const id = new URLSearchParams(location.search).get("content");
    return validId(id) ? id : null;
  });
  // The pieces still on their way, which the composer offers to link.
  const [pieces, setPieces] = useState<Content[]>([]);
  const draftId = useRef<string | null>(null);
  // A draft's video is already in Cloudflare, so publishing it doesn't upload it again.
  const storedMedia = useRef(new WeakMap<File, string>());
  // Each file goes up once, whether a draft or the post takes it first.
  const uploads = useRef(new WeakMap<File, Promise<string>>());
  // An open draft's edits from before a reload, read before the composer starts saving over them.
  const storedText = useRef<StoredText | null>(null);
  // What the open draft holds now, so an edit that changes nothing saves nothing.
  const savedDraft = useRef("");
  const autosaving = useRef<Promise<void>>(undefined);
  const [draftStatus, setDraftStatus] = useState<"saving" | "saved" | { failed: string }>();
  const [saving, setSaving] = useState(false);
  const preset = preferences.presets.find((p) => p.id === preferences.active) || preferences.presets[0];
  function updatePreset(patch: Partial<Preset>) {
    if (busy || submitted) return;
    setPreferences((p) => ({
      ...p,
      presets: p.presets.map((item) => (item.id === preset.id ? { ...item, ...patch } : item)),
    }));
  }
  // Before the first paint, so the composer's fields are drawn once, as this browser left them.
  useLayoutEffect(() => {
    try {
      const p = parsePreferences(localStorage.getItem(STORAGE_KEY));
      setPreferences(p);
      setCaption(p.presets.find((item) => item.id === p.active)?.caption || "");
    } catch {
      setError("Browser storage is unavailable. Presets will last for this visit.");
    }
    try {
      const stored: StoredText | null = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null");
      // An open draft's text comes back when the draft opens again, over the draft's own. Without the draft, a new
      // post starts empty.
      if (stored?.draft) {
        if (new URLSearchParams(location.search).get("draft") === stored.draft) storedText.current = stored;
      } else if (stored) fillText(stored);
    } catch {
      // A draft is a convenience; start empty without it.
    }
    try {
      const saved = JSON.parse(localStorage.getItem(PLACES_KEY) ?? "[]");
      if (Array.isArray(saved)) setRecentPlaces(saved.filter((place) => typeof place === "string").slice(0, 8));
    } catch {
      // Recent places are a convenience too.
    }
    try {
      setPostingTimes(parseSchedule(localStorage.getItem(SCHEDULE_KEY)));
    } catch {
      // The defaults stand in.
    }
    setReady(true);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once, when the server couldn't say
  useEffect(() => {
    if (initialAccess !== "loading") return;
    api("session")
      .then((data) => setAccess(data.allowed ? "owner" : "signin"))
      .catch((e) => {
        setError(e.message);
        setAccess("signin");
      });
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      setError("Could not save presets in this browser.");
    }
  }, [preferences, ready]);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(SCHEDULE_KEY, JSON.stringify(postingTimes));
    } catch {
      // They last for this visit.
    }
  }, [postingTimes, ready]);
  // What each platform has out or scheduled already, read when a post is to be scheduled and after each one is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new post is the trigger to read them again
  useEffect(() => {
    if (access !== "owner" || when === "now") return;
    api("schedule")
      .then((data) => setBusyTimes(data.busy ?? {}))
      .catch((e) => setError(e.message));
  }, [access, when, postsVersion]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the text and the draft's status are the trigger; draftJson reads them
  useEffect(() => {
    // Until a draft opens and takes back its edits, they stay stored; while it opens, its text isn't the owner's yet.
    if (!ready || openingDraft || storedText.current) return;
    try {
      const zh = { title: zhTitle, text: zhText, topics: zhTopicsText, location: zhPlace };
      const stored: StoredText = { title, caption, alt, tags: tagsText, short, zh, location: place };
      if (openDraftId) {
        stored.draft = openDraftId;
        stored.pending = draftJson() !== savedDraft.current;
      }
      if (openDraftId || title || caption || alt || tagsText || short || zhTitle || zhText || zhTopicsText || place)
        sessionStorage.setItem(DRAFT_KEY, JSON.stringify(stored));
      else sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      // Keep the draft in memory.
    }
  }, [
    title,
    caption,
    alt,
    tagsText,
    short,
    zhTitle,
    zhText,
    zhTopicsText,
    place,
    zhPlace,
    ready,
    openingDraft,
    openDraftId,
    draftStatus,
  ]);
  // The open draft keeps the owner's edits a moment after each one, so a reload or another device opens them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: every field of the draft is the trigger; draftJson and autosave read them
  useEffect(() => {
    if (!openDraftId || openingDraft || busy || submitted || draftJson() === savedDraft.current) return;
    const timer = window.setTimeout(() => {
      // One save at a time, so an older one never lands after a newer one.
      autosaving.current = (autosaving.current ?? Promise.resolve()).then(() => autosave(openDraftId));
    }, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [
    openDraftId,
    openingDraft,
    busy,
    submitted,
    preset.id,
    title,
    caption,
    alt,
    tagsText,
    short,
    zhTitle,
    zhText,
    zhTopicsText,
    place,
    zhPlace,
    cover,
    chineseVideo,
    files,
  ]);
  // Before the next paint, so the previews come in with everything else the files bring.
  useLayoutEffect(() => {
    const urls = files.map((file) => URL.createObjectURL(file));
    setPreviews(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [files]);
  useEffect(() => {
    if (chinesePreview) return () => URL.revokeObjectURL(chinesePreview);
  }, [chinesePreview]);
  // A notice is good news that needs no answer, so it steps aside on its own; errors wait to be read.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  // Each photo's date is read once, so adding more media keeps dates already read or edited.
  useEffect(() => {
    const unread = files.filter((file) => file.type.startsWith("image/") && !datesRead.current.has(file));
    if (!unread.length) return;
    let active = true;
    setReadingDates(true);
    async function readDates() {
      try {
        const { parse } = await import("exifr");
        const found = new Map(
          await Promise.all(
            unread.map(async (file) => {
              try {
                const exif = await parse(file, {
                  pick: ["DateTimeOriginal", "OffsetTimeOriginal"],
                  reviveValues: false,
                });
                return [file, exifDateTime(exif?.DateTimeOriginal, exif?.OffsetTimeOriginal)] as const;
              } catch {
                return [file, ""] as const;
              }
            }),
          ),
        );
        if (!active) return;
        for (const file of unread) datesRead.current.add(file);
        setDatesTaken((dates) => files.map((file, i) => dates[i] || found.get(file) || ""));
      } catch {
        // Reading EXIF is optional; manual capture dates remain available.
      } finally {
        if (active) setReadingDates(false);
      }
    }
    void readDates();
    return () => {
      active = false;
      setReadingDates(false);
    };
  }, [files]);
  async function refresh() {
    const data = await api("status");
    setHelperOnline(Boolean(data.helper?.last_seen && Date.now() - data.helper.last_seen < 90_000));
    setConnectedPlatforms(JSON.parse(data.helper?.platforms || "[]"));
    setSignedOut(data.signedOut ?? []);
    setConnections(data.connections || []);
  }
  useEffect(() => {
    if (access !== "owner") return;
    refresh().catch((e) => setError(e.message));
    // A hidden tab reads nothing, since every read counts against D1's daily cap, and catches up when it's shown.
    const poll = () => {
      if (!document.hidden) refresh().catch(() => setHelperOnline(false));
    };
    const timer = window.setInterval(poll, 10_000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [access]);
  // Linking a piece is optional, so the composer works the same when the pipeline can't be read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new post is the trigger to read it again
  useEffect(() => {
    if (access !== "owner" || tab !== "compose") return;
    let active = true;
    api("content")
      .then((result: { items: Content[] }) => {
        if (active) setPieces(result.items.filter((piece) => piece.stage !== "posted"));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [access, tab, postsVersion]);
  // The address keeps the linked piece, so a reload or coming back to Compose keeps it too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: navigate reads the address itself
  useEffect(() => {
    if (tab !== "compose") return;
    const params = new URLSearchParams(location.search);
    if (params.get("content") === contentId) return;
    if (contentId) params.set("content", contentId);
    else params.delete("content");
    const query = params.toString();
    navigate(location.pathname, query ? `?${query}` : "", true);
  }, [tab, contentId]);
  // A draft sent from the terminal shows its text and settings as soon as they arrive, then its videos follow.
  // Until they're in the composer stays locked, so it can't go out as a text post.
  useEffect(() => {
    if (access !== "owner") return;
    const id = new URLSearchParams(location.search).get("draft");
    if (!id) return;
    /** A draft's upload as a file. Videos show their progress; covers are small and come down without. */
    async function storedFile(media: string, name: string, progress?: { video: number; videos: number }) {
      if (progress) setDraftLoad({ ...progress, loaded: 0 });
      const response = await fetch(`/api/publisher/media/${media}`);
      if (!response.ok) throw new Error(`This draft's ${progress ? "video" : "cover"} has expired`);
      // A render per percent (or per megabyte without a total), not per network chunk.
      let shown = -1;
      const blob = progress
        ? await readWithProgress(response, (loaded, total) => {
            const step = total ? Math.floor((loaded / total) * 100) : Math.floor(loaded / 1e6);
            if (step === shown) return;
            shown = step;
            setDraftLoad({ ...progress, loaded, total });
          })
        : await response.blob();
      const file = new File([blob], name, { type: blob.type });
      storedMedia.current.set(file, media);
      return file;
    }
    async function openDraft(id: string) {
      setBusy(true);
      setOpeningDraft(true);
      setDraftProblem("");
      let filled = false;
      try {
        const draft: Draft = await api(`drafts/${id}`);
        filled = true;
        setPendingDraft({ zhVideo: Boolean(draft.zh?.video), cover: Boolean(draft.cover) });
        setOpenDraftId(id);
        if (draft.content) setContentId(draft.content);
        const active = draft.preset;
        if (active) setPreferences((p) => (p.presets.some((item) => item.id === active) ? { ...p, active } : p));
        // Edits this tab made before a reload that the draft didn't get in time win over its saved text.
        const edits = storedText.current?.draft === id && storedText.current.pending ? storedText.current : null;
        storedText.current = null;
        fillText(
          edits ?? {
            draft: id,
            title: draft.title,
            caption: draft.caption,
            alt: draft.alt,
            tags: draft.tagsText ?? draft.tags?.join(" ") ?? "",
            short: draft.short ?? "",
            zh: {
              title: draft.zh?.title ?? "",
              text: draft.zh?.text ?? "",
              topics: draft.zhTopicsText ?? draft.zh?.topics.join(" ") ?? "",
              location: draft.zh?.location ?? "",
            },
            location: draft.location ?? "",
          },
        );
        const videos = draft.zh?.video ? 2 : 1;
        const file = await storedFile(draft.video, draft.title, { video: 1, videos });
        const chinese = draft.zh?.video
          ? await storedFile(draft.zh.video, `${draft.title} (Chinese)`, { video: 2, videos })
          : undefined;
        const coverFile = draft.cover ? await storedFile(draft.cover, "cover.jpg") : undefined;
        const zhCoverFile = draft.zh?.cover ? await storedFile(draft.zh.cover, "cover-zh.jpg") : undefined;
        await showMedia([file], [""], [""]);
        setChineseVideo(chinese);
        setCover(coverFile && { file: coverFile, zh: zhCoverFile, at: draft.coverAt });
        draftId.current = id;
      } catch (e) {
        // Without its video the draft can't go out as written, so its text goes too, rather than wait to be sent as text.
        if (filled) {
          setTitle("");
          setCaption("");
          setAlt("");
          setTagsText("");
          setShort("");
          setZhTitle("");
          setZhText("");
          setZhTopicsText("");
          setPlace("");
          setZhPlace("");
          setOpenDraftId(null);
        }
        const message = e instanceof Error ? e.message : "Could not open this draft";
        setError(message);
        setDraftProblem(message);
      } finally {
        storedText.current = null;
        setPendingDraft(undefined);
        setOpeningDraft(false);
        setDraftLoad(undefined);
        setBusy(false);
      }
    }
    void openDraft(id);
  }, [access]);
  // Photos and videos pasted anywhere on Compose attach like the buttons do, and text pasted outside any field goes
  // into the post. Read through a ref so the listener always sees what's attached now.
  const paste = useRef<(event: ClipboardEvent) => void>(undefined);
  paste.current = (event) => {
    if (tab !== "compose" || busy || submitted) return;
    const pasted = Array.from(event.clipboardData?.files ?? []);
    if (pasted.length) {
      event.preventDefault();
      void chooseFiles(pasted);
      return;
    }
    const text = event.clipboardData?.getData("text/plain");
    const post = document.getElementById("publisher-post");
    if (!text || !(post instanceof HTMLTextAreaElement)) return;
    if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
    event.preventDefault();
    post.focus();
    // Inserted as typing, so it lands at the cursor and undo takes it back out.
    if (!document.execCommand("insertText", false, text)) {
      setCaption((current) => (current + text).slice(0, 5000));
      submission.current = null;
    }
  };
  useEffect(() => {
    if (access !== "owner") return;
    const listener = (event: ClipboardEvent) => paste.current?.(event);
    document.addEventListener("paste", listener);
    return () => document.removeEventListener("paste", listener);
  }, [access]);
  async function signIn() {
    setError("");
    setSigningIn(true);
    try {
      location.assign((await api("sign-in", { returnTo: location.pathname + location.search })).url);
    } catch (e) {
      setError((e as Error).message);
      setSigningIn(false);
    }
  }
  // Back from the account's page can bring this one as it was left, its button still waiting.
  useEffect(() => {
    const returned = () => setSigningIn(false);
    window.addEventListener("pageshow", returned);
    return () => window.removeEventListener("pageshow", returned);
  }, []);
  async function signOut() {
    try {
      await api("session", undefined, "DELETE");
      location.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function submit() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (readingDates) throw new Error("Reading photo dates. Try again in a moment.");
      if (!destinations.length) throw new Error(`None of the selected destinations take ${unavailableFor[kind]}.`);
      if (kind === "text" && !caption.trim()) throw new Error("Write something to post.");
      if (kind === "mixed" && !asCarousel) throw new Error(carouselRequired);
      if (needsTitle && !title.trim()) throw new Error(`Add a title for ${titledNames}.`);
      if (unplanned.length)
        throw new Error(
          when === "day"
            ? `Pick a day, or a time for ${unplanned.join(", ")}: none of its times are left that day.`
            : `${unplanned.join(", ")} has no free slot in the next two weeks. Pick a time for it.`,
        );
      const photo = kind === "photo";
      const mediaKinds = files.map((file) => (file.type.startsWith("video/") ? "video" : "photo"));
      const payload = (id: string, media: string[], zhVideo?: string, coverId?: string, zhCoverId?: string) => ({
        id,
        media,
        kind,
        mediaKinds: kind === "mixed" ? mediaKinds : undefined,
        carousel: kind === "mixed" ? (true as const) : undefined,
        ...text,
        zh: text.zh && zhVideo ? { ...text.zh, video: zhVideo, ...(zhCoverId ? { cover: zhCoverId } : {}) } : text.zh,
        alt: kind === "video" ? alt : "",
        alts: photo ? alts : undefined,
        datesTaken: photo ? datesTaken.map((date) => (date ? new Date(date).toISOString() : null)) : undefined,
        platforms: destinations,
        metadata: preset.metadata,
        visibility: preset.visibility,
        youtubeShort: youtubeShort || undefined,
        cover: coverId,
        location: sentLocation || undefined,
        schedule,
      });
      validatePost(
        payload(
          crypto.randomUUID(),
          files.map(() => crypto.randomUUID()),
          sentChineseVideo && crypto.randomUUID(),
          sentCover && crypto.randomUUID(),
          sendsZhCover ? crypto.randomUUID() : undefined,
        ),
      );
      const pending = (submission.current ||= { id: crypto.randomUUID(), media: [] });
      for (let i = pending.media.length; i < files.length; i++) pending.media.push(await uploadMedia(files[i]));
      if (sentChineseVideo) pending.zhVideo ||= await uploadMedia(sentChineseVideo);
      if (sentCover) pending.cover ||= await uploadMedia(sentCover.file);
      // Xiaohongshu's Chinese version shows its own frame from the same moment.
      if (sendsZhCover && sentCover && sentChineseVideo && !pending.zhCover)
        pending.zhCover = await uploadMedia(
          sentCover.zh ?? (await frameAt(sentChineseVideo, sentCover.at ?? 0, "cover-zh.jpg")),
        );
      // Freeze the request after uploading. A lost response retries the same job.
      pending.payload ||= payload(pending.id, pending.media, pending.zhVideo, pending.cover, pending.zhCover);
      setSubmitted(true);
      // The linked piece moves to Posted with the post; without one the post gets a piece of its own.
      await api(linkedPiece ? `jobs?content=${linkedPiece.id}` : "jobs", pending.payload);
      setSubmitted(false);
      setPostsVersion((v) => v + 1);
      // Uploads expire after 31 days; a small picture stays with the post for Analytics.
      const picture = cover?.file ?? files[0];
      if (picture)
        thumbnailOf(picture)
          .then((thumbnail) => saveThumbnail(pending.id, thumbnail))
          .catch(() => {});
      if (draftId.current) {
        const posted = draftId.current;
        // After any autosave on its way, which would put the draft back. If this delete is lost, the server still
        // refuses to queue the same video twice.
        (autosaving.current ?? Promise.resolve())
          .then(() => api(`drafts/${posted}`, undefined, "DELETE"))
          .catch(() => {})
          .finally(() => setDraftsVersion((v) => v + 1));
      }
      if (linkedPiece) setPieces((list) => list.filter((item) => item.id !== linkedPiece.id));
      if (sentLocation) {
        const next = [sentLocation, ...recentPlaces.filter((recent) => recent !== sentLocation)].slice(0, 8);
        setRecentPlaces(next);
        try {
          localStorage.setItem(PLACES_KEY, JSON.stringify(next));
        } catch {
          // The place is still offered for this visit.
        }
      }
      clearComposer();
      setNotice(schedule ? "Post scheduled." : "Post queued.");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not queue post");
    } finally {
      setBusy(false);
    }
  }
  async function translate() {
    setTranslating(true);
    setError("");
    try {
      const draft = await api("translate", { title, text: caption, tags: parseTags(tagsText) });
      setZhTitle(draft.title);
      setZhText(draft.text);
      setZhTopicsText(draft.topics.join(" "));
      submission.current = null;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not translate");
    } finally {
      setTranslating(false);
    }
  }
  function selectPreset(id: string) {
    setPreferences((p) => ({ ...p, active: id }));
    setShortChoice(undefined);
    submission.current = null;
  }
  function clearMedia() {
    setFiles([]);
    setChineseVideo(undefined);
    setCover(undefined);
    setVideo(undefined);
    setShortChoice(undefined);
    setAsCarousel(false);
    setAlts([]);
    setDatesTaken([]);
    submission.current = null;
  }
  /** Empties the composer for the next post, letting go of the draft it held. */
  function clearComposer() {
    if (draftId.current) {
      draftId.current = null;
      setOpenDraftId(null);
      window.history.replaceState(null, "", location.pathname);
    }
    savedDraft.current = "";
    setDraftStatus(undefined);
    setDraftProblem("");
    setContentId(null);
    clearMedia();
    setPlace("");
    setZhPlace("");
    setTitle("");
    setAlt("");
    setCaption(preset.caption);
    setTagsText("");
    setShort("");
    setZhTitle("");
    setZhText("");
    setZhTopicsText("");
    // "When" stays, so the next post can follow this one; times set by hand were for this one.
    setOwnTimes({});
  }
  /** Changes one platform's posting times, which "Next free slot" and "On a day" follow. */
  function updatePostingTimes(platform: Platform, patch: Partial<Schedule[Platform]>) {
    setPostingTimes((times) => ({ ...times, [platform]: { ...times[platform], ...patch } }));
    submission.current = null;
  }
  /** Puts text back in the composer. An empty caption keeps the preset's, unless it's a draft's. */
  function fillText(text: StoredText) {
    const field = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
    setTitle(field(text.title, 100));
    if (text.caption || text.draft) setCaption(field(text.caption, 5000));
    setAlt(field(text.alt, 1000));
    setTagsText(field(text.tags, 1000));
    setShort(field(text.short, 1000));
    setZhTitle(field(text.zh?.title, 100));
    setZhText(field(text.zh?.text, 5000));
    setZhTopicsText(field(text.zh?.topics, 500));
    setPlace(field(text.location, MAX_LOCATION));
    setZhPlace(field(text.zh?.location, MAX_LOCATION));
  }
  /** Uploads a file once; a draft or the post that takes it again gets the same id. */
  function uploadMedia(file: File): Promise<string> {
    const stored = storedMedia.current.get(file);
    if (stored) return Promise.resolve(stored);
    let upload = uploads.current.get(file);
    if (!upload) {
      upload = (async () => {
        const response = await fetch("/api/publisher/media", {
          method: "POST",
          headers: { "Content-Type": file.type },
          body: file,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Upload failed");
        storedMedia.current.set(file, result.id);
        return result.id as string;
      })();
      // A failed upload can be tried again.
      upload.catch(() => uploads.current.delete(file));
      uploads.current.set(file, upload);
    }
    return upload;
  }
  /** The composer as a draft, with `idOf` naming each upload. A draft is one video and its text. */
  function draftFields(idOf: (file: File) => string | undefined) {
    if (kind !== "video" || files.length !== 1) return null;
    const words = (text: string) =>
      parseTags(text)
        .filter((word) => word.length <= 100)
        .slice(0, 30);
    const zhVideo = chineseVideo && idOf(chineseVideo);
    const coverId = cover && idOf(cover.file);
    const zhCover = zhVideo && coverId && cover?.zh && idOf(cover.zh);
    return {
      video: idOf(files[0]),
      preset: preset.id,
      title,
      caption,
      alt,
      tags: words(tagsText),
      tagsText,
      short,
      zh: {
        title: zhTitle,
        text: zhText,
        topics: words(zhTopicsText),
        ...(zhVideo ? { video: zhVideo } : {}),
        ...(zhCover ? { cover: zhCover } : {}),
        ...(zhPlace.trim() ? { location: zhPlace.trim() } : {}),
      },
      zhTopicsText,
      ...(coverId ? { cover: coverId, ...(cover?.at !== undefined ? { coverAt: cover.at } : {}) } : {}),
      location: place.trim(),
      ...(contentId ? { content: contentId } : {}),
    };
  }
  /** The open draft as the composer has it, with anything not uploaded yet marked, to tell whether it's saved. */
  function draftJson() {
    return JSON.stringify(draftFields((file) => storedMedia.current.get(file) ?? "unsaved"));
  }
  /** Saves the composer's edits to the open draft. A new cover goes up with them; a new video waits for Save. */
  async function autosave(id: string) {
    setDraftStatus("saving");
    try {
      if (cover) await uploadMedia(cover.file);
      if (cover?.zh && chineseVideo) await uploadMedia(cover.zh);
      const body = draftFields((file) => storedMedia.current.get(file));
      if (!body?.video || (chineseVideo && !body.zh.video)) {
        setDraftStatus(undefined);
        return;
      }
      const json = JSON.stringify(body);
      if (json !== savedDraft.current) await api(`drafts/${id}`, body, "PUT");
      if (draftId.current !== id) return;
      savedDraft.current = json;
      setDraftStatus("saved");
    } catch (e) {
      if (draftId.current === id) setDraftStatus({ failed: e instanceof Error ? e.message : "Could not save" });
    }
  }
  /** Saves the post as a draft, the open one or a new one, uploading what it needs, and starts a new post. */
  async function saveToDrafts() {
    setBusy(true);
    setSaving(true);
    setError("");
    setNotice("");
    try {
      // An autosave still on its way could land after this save and undo it.
      await autosaving.current;
      for (const file of [files[0], chineseVideo, cover?.file, chineseVideo && cover?.zh])
        if (file) await uploadMedia(file);
      const body = draftFields((file) => storedMedia.current.get(file));
      if (!body?.video) throw new Error("A draft is one video and its text.");
      const id = draftId.current;
      if (id) await api(`drafts/${id}`, body, "PUT");
      else await api("drafts", body);
      clearComposer();
      setDraftsVersion((v) => v + 1);
      setNotice("Saved to drafts.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the draft");
    } finally {
      setSaving(false);
      setBusy(false);
    }
  }
  /** Media lists stay index-aligned with each photo's description and date. */
  async function showMedia(next: File[], nextAlts: string[], nextDates: string[]) {
    const first = next.find((file) => file.type.startsWith("video/"));
    const shape = first && (await videoShape(first));
    // A cover belongs to the video it was taken from.
    if (first !== files.find((file) => file.type.startsWith("video/"))) setCover(undefined);
    // A Chinese version belongs to the video it translates, so it goes when no video is left.
    if (!first) setChineseVideo(undefined);
    setVideo(shape);
    setDraftProblem("");
    setShortChoice(undefined);
    setAsCarousel(false);
    setFiles(next);
    setAlts(nextAlts);
    setDatesTaken(nextDates);
    submission.current = null;
    setError("");
  }
  function removeFile(index: number) {
    const keep = (_: unknown, i: number) => i !== index;
    void showMedia(files.filter(keep), alts.filter(keep), datesTaken.filter(keep));
  }
  // Picked media adds to what's attached, so photos and videos can go out together.
  async function chooseFiles(picked: File[]) {
    if (!picked.length) return;
    const next = [...files, ...picked];
    if (
      next.length > MAX_PHOTOS ||
      next.some((f) => !f.type.startsWith("image/") && !f.type.startsWith("video/")) ||
      next.some((f) => f.size > (f.type.startsWith("video/") ? 90e6 : 30e6))
    ) {
      setError(`Attach up to ${MAX_PHOTOS} photos and videos: photos up to 30 MB, videos up to 90 MB.`);
      return;
    }
    const blank = picked.map(() => "");
    await showMedia(next, [...alts, ...blank], [...datesTaken, ...blank]);
  }
  function chooseChineseVideo(file: File) {
    if (!file.type.startsWith("video/") || file.size > 90e6) {
      setError("The Chinese version is one video, up to 90 MB.");
      return;
    }
    setChineseVideo(file);
    submission.current = null;
    setError("");
  }
  // The attachments decide the kind; the preset's destinations that can't take it are skipped. A draft is a video post
  // while its video is still coming down.
  const kind: PostKind = !files.length && openingDraft ? "video" : postKind(files);
  const reasons = Object.fromEntries(
    platforms.map((p) => [p, unsupported(p, kind, files.length, video?.seconds)]),
  ) as Record<Platform, string | null>;
  const destinations = preset.platforms.filter((p) => !reasons[p]);
  const titledNames = destinations
    .filter((p) => titleFor(p, kind))
    .map((p) => platformNames[p])
    .join(", ");
  const needsTitle = titledNames !== "";
  const rednote = destinations.includes("xiaohongshu");
  const sentChineseVideo = rednote && kind === "video" ? chineseVideo : undefined;
  const namesOf = (list: Platform[]) => list.map((p) => platformNames[p]).join(", ");
  const coverTargets = kind === "video" ? destinations.filter((p) => coverPlatforms.includes(p)) : [];
  const sentCover = coverTargets.length ? cover : undefined;
  const locationTargets = destinations.filter((p) => locationPlatforms.includes(p));
  // Photo descriptions go to Grain, Bluesky and Lens; Grain also shows when each photo was taken.
  const describedFor = destinations.filter((p) => p === "grain" || p === "bluesky" || p === "lens");
  const dated = destinations.includes("grain");
  const sentLocation = locationTargets.length ? place.trim() : "";
  // Xiaohongshu's Chinese version gets its own cover: the draft's, or its frame at the chosen moment.
  const sendsZhCover = Boolean(sentCover && sentChineseVideo && (sentCover.zh || sentCover.at !== undefined));
  const toYouTube = kind === "video" && destinations.includes("youtube");
  const canReframe = toYouTube && reframesToShort(video);
  const youtubeShort = canReframe && (shortChoice ?? preset.id === "short");
  const videoLabel = (p: Platform) => {
    if (p !== "youtube") return videoFormat(p, video);
    if (youtubeShort) return "Short";
    // Short-form video expects a Short; past three minutes YouTube keeps it a regular video.
    if (preset.id === "short" && video && video.seconds > 180) return "Video · over 3 minutes";
    return videoFormat(p, video);
  };
  const formatLabel = (p: Platform) => (kind === "video" ? videoLabel(p) : postFormat(p, kind, files.length));
  // A destination's toggle names what the post becomes there. One it can't take is dimmed, and when the preset wanted
  // it the limit it's over is said under the row, unless the attachments already say why; a mixed post's never do.
  const overLimit = platforms.filter(
    (p) => reasons[p] && preset.platforms.includes(p) && (support[p].includes(kind) || kind === "mixed"),
  );
  // One text for everyone; X, Bluesky and Farcaster may take a short version, Xiaohongshu its Chinese one.
  const text = {
    title: needsTitle ? title : "",
    caption,
    tags: parseTags(tagsText),
    short: short.trim() ? short : undefined,
    zh: rednote
      ? {
          title: zhTitle,
          text: zhText,
          topics: parseTags(zhTopicsText),
          ...(zhPlace.trim() ? { location: zhPlace.trim() } : {}),
        }
      : undefined,
  };
  const versions = destinations.map((platform) => {
    const variant = renderVariant(platform, text);
    return { platform, variant, issue: problem(platform, variant) };
  });
  const brief: Platform[] = destinations.filter((p) => p === "twitter" || p === "bluesky" || p === "farcaster");
  // The counter follows the destination whose limit the main text is closest to.
  const counted = versions
    .filter(({ platform }) => platform !== "xiaohongshu" && !(text.short && brief.includes(platform)))
    .map(({ platform, variant }) => ({ platform, ...usage(platform, variant).at(-1)! }))
    .sort((a, b) => b.used / b.limit - a.used / a.limit)[0];
  // The tightest limit first, so as the text grows each one it passes comes in after the last.
  const issues = versions
    .filter(({ issue }) => issue)
    .sort((a, b) => limitPassed(a.platform, a.variant) - limitPassed(b.platform, b.variant));
  if (preset.visibility !== "PUBLIC" && destinations.some((p) => publicOnly(p, kind)))
    issues.push({
      platform: "youtube",
      variant: renderVariant("youtube", text),
      issue: "shows photo posts to everyone: set YouTube visibility to Public",
    });
  // A scheduled post's time on each destination: the owner's own, else the platform's next free slot or its first
  // time on the chosen day, at least ten minutes out.
  const earliest = Date.now() + 10 * 60_000;
  const plan =
    when === "now"
      ? []
      : destinations.map((platform) => ({
          platform,
          at:
            ownTimes[platform] ??
            (when === "next"
              ? nextSlot(postingTimes[platform], busyTimes[platform] ?? [], earliest)
              : slotOnDay(postingTimes[platform], day, earliest)),
        }));
  const unplanned = plan.filter(({ at }) => at === null).map(({ platform }) => platformNames[platform]);
  const schedule =
    when === "now" ? undefined : Object.fromEntries(plan.flatMap(({ platform, at }) => (at ? [[platform, at]] : [])));
  const linkedPiece = pieces.find((piece) => piece.id === contentId);
  // What the fields under the post are depends on this browser's presets and, for a draft, on its settings, so they're
  // shown once those are read.
  const settled = ready && (!openingDraft || pendingDraft !== undefined);
  let publishLabel = `Publish to ${destinations.length} ${destinations.length === 1 ? "place" : "places"}`;
  // A signed-out account's posts wait for it to sign in again, as a disconnected one's wait to connect.
  const missingPlatforms = destinations.filter(
    (platform) => !connectedPlatforms.includes(platform) || signedOut.includes(platform),
  );
  if (!helperOnline || missingPlatforms.length) publishLabel = "Queue post";
  if (when !== "now")
    publishLabel = `Schedule for ${destinations.length} ${destinations.length === 1 ? "place" : "places"}`;
  if (submitted) publishLabel = "Retry queue request";
  if (busy && !openingDraft && !saving) publishLabel = "Uploading…";
  // An open draft says whether the owner's edits are in it yet.
  const newVideo = [files[0], chineseVideo].some((file) => file && !storedMedia.current.has(file));
  let draftNote = "";
  if (draftStatus === "saving") draftNote = "Saving draft…";
  if (draftStatus === "saved") draftNote = "Draft saved";
  if (typeof draftStatus === "object") draftNote = `Couldn't save the draft: ${draftStatus.failed}`;
  if (newVideo) draftNote = "Save draft to keep the new video";
  if (!openDraftId || openingDraft) draftNote = "";
  const waiting = missingPlatforms.length
    ? `Waiting for ${missingPlatforms.map((platform) => platformNames[platform]).join(", ")}: sign in from Accounts.`
    : "";
  if (busy && openingDraft) {
    const percent = draftLoad?.total ? ` ${Math.floor((draftLoad.loaded / draftLoad.total) * 100)}%` : "";
    publishLabel = `Loading video…${percent}`;
  }
  // Both of the Pipeline tab's views lead with it, in the same place.
  const viewSwitch = (
    <div
      className="publisher-view-switch"
      ref={(group) => {
        if (!group || !viewFocused.current) return;
        viewFocused.current = false;
        group.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
      }}
    >
      <SegmentedControl
        label="View"
        value={pipelineView}
        onValueChange={(next) => showView(next as PipelineView)}
        options={[
          { value: "board", label: "Board" },
          { value: "history", label: "History" },
        ]}
      />
    </div>
  );
  return (
    <main className="publisher" style={{ minHeight: floor || undefined }}>
      <header className="publisher-header">
        <a href="https://kualta.dev">
          kualta<span> / post</span>
        </a>
        <div className="publisher-header-tools">
          {access === "owner" && (
            <span className="helper-status">
              <i data-online={helperOnline} />
              <PublisherSteady among={laptopLabels}>{laptopLabels[helperOnline ? 0 : 1]}</PublisherSteady>
            </span>
          )}
          <ThemeToggle />
        </div>
      </header>
      {access !== "owner" ? (
        <section className="publisher-login">
          <h1>Post</h1>
          <p>
            {signInProblem && Object.hasOwn(signInProblems, signInProblem)
              ? signInProblems[signInProblem]
              : "Sign in to publish."}
          </p>
          <Button size="lg" className="publisher-wide" disabled={access === "loading" || signingIn} onClick={signIn}>
            <PublisherSteady among={["Sign in", "Loading…"]}>
              {access === "loading" || signingIn ? "Loading…" : "Sign in"}
            </PublisherSteady>
          </Button>
        </section>
      ) : (
        <>
          <nav ref={tabsBar} className="publisher-tabs" aria-label="Publisher sections">
            <Tabs value={tab} onValueChange={(next) => openTab(next as Tab)}>
              <TabsList aria-label="Publisher sections">
                {tabNames.map(([value, name]) => (
                  <TabsTrigger key={value} value={value}>
                    {name}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </nav>
          {tab === "pipeline" && pipelineView === "board" && (
            <PublisherPipeline
              viewSwitch={viewSwitch}
              request={api}
              onError={setError}
              onCompose={(id) => {
                setContentId(id);
                openTab("compose");
              }}
              statsHref={(job) => `${tabPath(base, "analytics")}?post=${job}`}
              postsVersion={postsVersion}
            />
          )}
          {tab === "pipeline" && pipelineView === "history" && (
            <PublisherHistory
              viewSwitch={viewSwitch}
              request={api}
              onError={setError}
              composer={tabPath(base, "compose")}
              openDraft={openDraftId}
              draftsVersion={draftsVersion}
              postsVersion={postsVersion}
            />
          )}
          {tab === "analytics" && (
            <PublisherAnalytics
              request={api}
              online={helperOnline}
              search={address.search}
              onNavigate={(search, replace) => navigate(tabPath(base, "analytics"), search, replace)}
            />
          )}
          {tab === "site" && (
            <PublisherSite
              request={api}
              search={address.search}
              onNavigate={(search, replace) => navigate(tabPath(base, "site"), search, replace)}
            />
          )}
          {tab === "calendar" && (
            <PublisherCalendar
              request={api}
              onError={setError}
              search={address.search}
              onNavigate={(search, replace) => navigate(tabPath(base, "calendar"), search, replace)}
              postsVersion={postsVersion}
            />
          )}
          {tab === "footage" && (
            <PublisherFootage
              request={api}
              online={helperOnline}
              connected={connectedPlatforms.includes("youtube-footage")}
              signedOut={signedOut.includes("youtube-footage")}
              onAccounts={() => openTab("accounts")}
              onGrade={(clip) => {
                setGradeClip({ clip, n: Date.now() });
                openTab("grade");
              }}
              statsHref={(job) => `${tabPath(base, "analytics")}?post=${job}`}
              onProgress={setFootagePercent}
              showMac={macAsked}
              search={address.search}
              onNavigate={(search, replace) => navigate(tabPath(base, "footage"), search, replace)}
            />
          )}
          {/* Once opened, the grade app stays loaded while other tabs are shown, so coming back doesn't load it again. */}
          {gradeOpened && (
            <div className="publisher-grade-tab" hidden={tab !== "grade"}>
              <PublisherGrade
                open={gradeClip}
                active={tab === "grade"}
                onProgress={setGradePercent}
                onFootage={() => {
                  setMacAsked(Date.now());
                  openTab("footage");
                }}
              />
            </div>
          )}
          {tab === "accounts" && (
            <>
              <PublisherConnections
                online={helperOnline}
                connected={connectedPlatforms}
                signedOut={signedOut}
                connections={connections}
                request={api}
                refresh={refresh}
                onError={setError}
              />
              <div className="publisher-connection">
                <Accordion
                  defaultOpen={-1}
                  items={[
                    {
                      title: "Laptop connection",
                      content: (
                        <>
                          <p data-unsaid={helperOnline || undefined}>
                            Pair with <code>bun run publisher connect</code>
                          </p>
                          {token && (
                            <div className="publisher-field">
                              <Input
                                label="Pairing key · shown once · replaces the previous one"
                                readOnly
                                value={token}
                                onFocus={(e) => e.target.select()}
                                autoComplete="off"
                              />
                            </div>
                          )}
                          <div className="publisher-actions">
                            <Button
                              variant="secondary"
                              onClick={async () => {
                                try {
                                  setToken((await api("pair", {})).token);
                                } catch (e) {
                                  setError((e as Error).message);
                                }
                              }}
                            >
                              Generate pairing key
                            </Button>
                            <Button
                              variant="danger"
                              onClick={async () => {
                                try {
                                  await api("pair", undefined, "DELETE");
                                  setToken("");
                                  setHelperOnline(false);
                                } catch (e) {
                                  setError((e as Error).message);
                                }
                              }}
                            >
                              Disconnect laptop
                            </Button>
                          </div>
                        </>
                      ),
                    },
                  ]}
                />
                <Button variant="secondary" className="publisher-sign-out" onClick={signOut}>
                  Sign out
                </Button>
              </div>
            </>
          )}
          <div hidden={tab !== "compose"}>
            <h1 className="publisher-hidden">New post</h1>
            <div className="publisher-compose" data-unsettled={!settled || undefined}>
              {/* Files can also be dropped anywhere on the composer, or pasted anywhere on Compose. */}
              <div
                className="publisher-composer"
                data-dragging={dragging}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes("Files")) return;
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
                }}
                onDrop={(event) => {
                  if (!event.dataTransfer.files.length) return;
                  event.preventDefault();
                  setDragging(false);
                  if (!busy && !submitted) void chooseFiles(Array.from(event.dataTransfer.files));
                }}
              >
                <textarea
                  id="publisher-post"
                  className="publisher-raw"
                  aria-label="Post"
                  value={caption}
                  maxLength={5000}
                  disabled={busy || submitted}
                  onChange={(e) => {
                    setCaption(e.target.value);
                    submission.current = null;
                  }}
                  placeholder={openingDraft ? "Opening draft…" : "What's happening?"}
                  rows={5}
                />
                <div className="publisher-composer-tools">
                  <MediaButton
                    accept="image/*"
                    multiple
                    label="Photos"
                    hint={`Up to ${MAX_PHOTOS} photos, 30 MB each`}
                    Icon={ImageIcon}
                    disabled={busy || submitted}
                    onFiles={(next) => void chooseFiles(next)}
                  />
                  <MediaButton
                    accept="video/*"
                    multiple
                    label="Video"
                    hint="Videos up to 90 MB each"
                    Icon={VideoIcon}
                    disabled={busy || submitted}
                    onFiles={(next) => void chooseFiles(next)}
                  />
                  {(!!files.length || openingDraft || draftProblem) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy || submitted || !files.length}
                      onClick={clearMedia}
                    >
                      <CloseIcon size={16} />
                      Remove media
                    </Button>
                  )}
                  <small className="publisher-count" data-over={counted && counted.used > counted.limit}>
                    <PublisherSteady among={counts}>
                      {counted ? `${counted.used} / ${counted.limit} · ${platformNames[counted.platform]}` : ""}
                    </PublisherSteady>
                  </small>
                </div>
              </div>
              {/* Where the draft's video will be, as big as it will be. */}
              {openingDraft && !previews.length && (
                <div className="publisher-stage publisher-draft-loading" role="status" aria-live="polite">
                  <p>
                    Opening draft
                    {draftLoad && draftLoad.videos > 1 && (
                      <span>
                        {" "}
                        · Video {draftLoad.video} of {draftLoad.videos}
                      </span>
                    )}
                  </p>
                  {/* There from the start, so the size coming in moves nothing. */}
                  <Progress
                    className="publisher-wide"
                    value={draftLoad?.total ? draftLoad.loaded : 0}
                    max={draftLoad?.total || 1}
                    label="Draft video downloaded"
                  />
                  <small>
                    {draftLoad ? describeProgress(draftLoad.loaded, draftLoad.total) : "Reading the draft…"}
                  </small>
                </div>
              )}
              {draftProblem && !openingDraft && !files.length && (
                <div className="publisher-stage publisher-draft-loading">
                  <p>{draftProblem}</p>
                  <Button variant="secondary" size="sm" onClick={() => setDraftProblem("")}>
                    Dismiss
                  </Button>
                </div>
              )}
              {!!previews.length && (
                <div className="publisher-previews" data-single-video={kind === "video" || undefined}>
                  {previews.map((url, i) => (
                    <figure key={url}>
                      {files[i]?.type.startsWith("video/") ? (
                        <video src={url} controls={kind === "video"} muted={kind !== "video"} playsInline />
                      ) : (
                        <img src={url} alt={files[i]?.name || "Selected photo"} />
                      )}
                      <button
                        type="button"
                        className="publisher-raw"
                        aria-label={`Remove ${files[i]?.name || "media"}`}
                        disabled={busy || submitted}
                        onClick={() => removeFile(i)}
                      >
                        <CloseIcon aria-hidden="true" />
                      </button>
                    </figure>
                  ))}
                </div>
              )}
              {kind === "mixed" && (
                <div className="publisher-carousel">
                  <Checkbox
                    label="Post as one carousel"
                    checked={asCarousel}
                    disabled={busy || submitted}
                    onCheckedChange={(checked) => {
                      setAsCarousel(checked === true);
                      submission.current = null;
                    }}
                  />
                </div>
              )}
              <div className="publisher-destinations" role="group" aria-label="Share to">
                {platforms.map((p) => {
                  const format = !reasons[p] && formatLabel(p);
                  return (
                    <label key={p} data-unavailable={Boolean(reasons[p])} title={reasons[p] ?? undefined}>
                      <input
                        type="checkbox"
                        checked={preset.platforms.includes(p) && !reasons[p]}
                        disabled={busy || submitted || Boolean(reasons[p])}
                        onChange={() => {
                          submission.current = null;
                          updatePreset({
                            platforms: preset.platforms.includes(p)
                              ? preset.platforms.filter((v) => v !== p)
                              : [...preset.platforms, p],
                          });
                        }}
                      />
                      <PlatformIcon platform={p} size={15} />
                      {platformNames[p]}
                      {format && (
                        <>
                          {" "}
                          <small>{format}</small>
                        </>
                      )}
                    </label>
                  );
                })}
                <div className="publisher-send-actions">
                  {(kind === "video" || draftProblem) && (
                    <Button
                      variant="secondary"
                      className="publisher-save"
                      disabled={busy || submitted || files.length !== 1}
                      onClick={saveToDrafts}
                    >
                      <PublisherSteady among={["Save draft"]}>{saving ? "Saving…" : "Save draft"}</PublisherSteady>
                    </Button>
                  )}
                  <Button
                    className="publish-button"
                    disabled={
                      busy ||
                      !destinations.length ||
                      (kind === "text" && !caption.trim()) ||
                      (kind === "mixed" && !asCarousel)
                    }
                    onClick={submit}
                  >
                    <PublisherSteady among={publishLabels}>{publishLabel}</PublisherSteady>
                  </Button>
                </div>
              </div>
              {/* Always as tall, so a note coming or going moves nothing under it; more than fit scroll. */}
              <div className="publisher-send-notes">
                {settled && (
                  <>
                    <div className="publisher-note publisher-send-status">
                      {openDraftId && (
                        <p role="status" title={draftNote}>
                          <PublisherSteady among={["Saving draft…"]}>{draftNote}</PublisherSteady>
                        </p>
                      )}
                      <p title={waiting}>{waiting}</p>
                    </div>
                    {!destinations.length && (
                      <p className="publisher-note">None of the selected destinations take {unavailableFor[kind]}.</p>
                    )}
                    {overLimit.map((p) => (
                      <p key={p} className="publisher-note">
                        {platformNames[p]} {reasons[p]}.
                      </p>
                    ))}
                    {issues.map(({ platform, issue }) => (
                      <p key={platform} className="publisher-problem">
                        {platformNames[platform]}: {issue}
                      </p>
                    ))}
                  </>
                )}
              </div>
              {kind === "video" && (
                <div className="publisher-field">
                  <Input
                    label="Video description · Bluesky, Lens"
                    value={alt}
                    maxLength={1000}
                    disabled={busy || submitted}
                    onChange={(e) => {
                      setAlt(e.target.value);
                      submission.current = null;
                    }}
                  />
                </div>
              )}
              {needsTitle && (
                <div className="publisher-field">
                  <Input
                    label={`Title · ${titledNames}`}
                    value={title}
                    maxLength={100}
                    disabled={busy || submitted}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      submission.current = null;
                    }}
                  />
                </div>
              )}
              <div className="publisher-field">
                <Input
                  label="Tags"
                  value={tagsText}
                  maxLength={1000}
                  disabled={busy || submitted}
                  onChange={(e) => {
                    setTagsText(e.target.value);
                    submission.current = null;
                  }}
                  placeholder="#travel #bogota"
                />
              </div>
              <div className="publisher-field">
                <Select
                  label="Pipeline"
                  value={linkedPiece?.id ?? NO_PIECE}
                  disabled={busy || submitted}
                  onValueChange={(id) => setContentId(id === NO_PIECE ? null : id)}
                  options={[
                    { value: NO_PIECE, label: "Not in the pipeline" },
                    // Closest to posting first.
                    ...[...stages]
                      .reverse()
                      .flatMap((stage) =>
                        pieces
                          .filter((piece) => piece.stage === stage)
                          .map((piece) => ({ value: piece.id, label: `${stageNames[stage]} · ${pieceLabel(piece)}` })),
                      ),
                  ]}
                />
              </div>
              {!!locationTargets.length && (
                <div className="publisher-field">
                  <Input
                    label={`Location · ${namesOf(locationTargets)}`}
                    value={place}
                    maxLength={MAX_LOCATION}
                    list="publisher-places"
                    disabled={busy || submitted}
                    onChange={(e) => {
                      setPlace(e.target.value);
                      submission.current = null;
                    }}
                    placeholder="Bogotá, Colombia"
                  />
                  <datalist id="publisher-places">
                    {recentPlaces.map((recent) => (
                      <option key={recent} value={recent} />
                    ))}
                  </datalist>
                </div>
              )}
              {!!brief.length && (
                <div className="publisher-field">
                  <Textarea
                    label={`Short version · ${namesOf(brief)}`}
                    value={short}
                    maxLength={1000}
                    rows={2}
                    disabled={busy || submitted}
                    onChange={(e) => {
                      setShort(e.target.value);
                      submission.current = null;
                    }}
                  />
                </div>
              )}
              {kind === "photo" && !!describedFor.length && (
                <fieldset className="publisher-photo-details publisher-group">
                  <legend>
                    Photos<span className="publisher-for"> · {namesOf(describedFor)}</span>
                  </legend>
                  {files.map((file, index) => (
                    <div key={`${file.name}-${index}`} className="publisher-photo" data-dated={dated || undefined}>
                      <img src={previews[index]} alt="" />
                      <input
                        className="publisher-raw"
                        aria-label={`Description of ${file.name}`}
                        placeholder="Description"
                        value={alts[index] || ""}
                        maxLength={1000}
                        disabled={busy || submitted}
                        onChange={(event) => {
                          const value = event.target.value;
                          setAlts((list) => list.map((item, i) => (i === index ? value : item)));
                          submission.current = null;
                        }}
                      />
                      {dated && (
                        <input
                          className="publisher-raw"
                          type="datetime-local"
                          step="1"
                          aria-label={`Date taken for ${file.name}`}
                          title="Date taken"
                          disabled={busy || submitted || readingDates}
                          value={datesTaken[index] || ""}
                          onChange={(event) => {
                            const value = event.target.value;
                            setDatesTaken((dates) => dates.map((date, i) => (i === index ? value : date)));
                            submission.current = null;
                          }}
                        />
                      )}
                    </div>
                  ))}
                </fieldset>
              )}
              {kind === "video" && !!coverTargets.length && (
                <PublisherCover
                  video={files[0]}
                  value={cover}
                  pending={pendingDraft?.cover ? "Loading the draft's cover…" : ""}
                  onChange={(next) => {
                    setCover(next);
                    submission.current = null;
                  }}
                  platforms={namesOf(coverTargets)}
                  disabled={busy || submitted}
                  onError={setError}
                />
              )}
              {rednote && (
                <PublisherChinese
                  value={{ title: zhTitle, text: zhText, topics: zhTopicsText }}
                  onChange={(zh) => {
                    setZhTitle(zh.title);
                    setZhText(zh.text);
                    setZhTopicsText(zh.topics);
                    submission.current = null;
                  }}
                  onTranslate={() => void translate()}
                  translating={translating}
                  canTranslate={Boolean(title.trim() || caption.trim())}
                  disabled={busy || submitted}
                  place={
                    locationTargets.includes("xiaohongshu") && (
                      <div className="publisher-field">
                        <Input
                          label="Location"
                          value={zhPlace}
                          maxLength={MAX_LOCATION}
                          disabled={busy || submitted}
                          onChange={(e) => {
                            setZhPlace(e.target.value);
                            submission.current = null;
                          }}
                          placeholder="波哥大"
                        />
                      </div>
                    )
                  }
                >
                  {kind === "video" && (
                    <div className="publisher-zh-video">
                      {chineseVideo && (
                        <div className="publisher-previews" data-single-video>
                          <figure>
                            <video src={chinesePreview} controls playsInline />
                            <button
                              type="button"
                              className="publisher-raw"
                              aria-label="Remove the Chinese version"
                              disabled={busy || submitted}
                              onClick={() => {
                                setChineseVideo(undefined);
                                submission.current = null;
                              }}
                            >
                              <CloseIcon aria-hidden="true" />
                            </button>
                          </figure>
                        </div>
                      )}
                      {!chineseVideo && pendingDraft?.zhVideo && (
                        <p className="publisher-stage publisher-note">Loading the Chinese version…</p>
                      )}
                      {!chineseVideo && !pendingDraft?.zhVideo && (
                        <MediaButton
                          accept="video/*"
                          label="Chinese version"
                          hint="Up to 90 MB"
                          Icon={VideoIcon}
                          disabled={busy || submitted}
                          onFiles={([file]) => file && chooseChineseVideo(file)}
                        />
                      )}
                    </div>
                  )}
                </PublisherChinese>
              )}
              <div className="publisher-options">
                <span id="publisher-presets" className="publisher-field-name">
                  Presets
                </span>
                <nav className="publisher-presets" aria-labelledby="publisher-presets">
                  {preferences.presets.map((p) => (
                    <Button
                      key={p.id}
                      size="sm"
                      variant={p.id === preset.id ? "primary" : "secondary"}
                      aria-pressed={p.id === preset.id}
                      disabled={busy || submitted}
                      onClick={() => selectPreset(p.id)}
                    >
                      {p.name}
                    </Button>
                  ))}
                </nav>
                {/* Side by side, so the question a horizontal video brings has its place before the video is read. */}
                {destinations.includes("youtube") && (
                  <div className="publisher-youtube">
                    <Select
                      label="YouTube visibility"
                      value={preset.visibility}
                      disabled={busy || submitted}
                      onValueChange={(visibility) => updatePreset({ visibility: visibility as Preset["visibility"] })}
                      options={[
                        { value: "PRIVATE", label: "Private" },
                        { value: "UNLISTED", label: "Unlisted" },
                        { value: "PUBLIC", label: "Public" },
                      ]}
                    />
                    {canReframe && (
                      <Checkbox
                        label="Post as a Short"
                        checked={youtubeShort}
                        disabled={busy || submitted}
                        onCheckedChange={(checked) => {
                          setShortChoice(checked === true);
                          submission.current = null;
                        }}
                      />
                    )}
                  </div>
                )}
                <div className="publisher-field">
                  <Select
                    label="When"
                    value={when}
                    disabled={busy || submitted}
                    onValueChange={(next) => {
                      setWhen(next as typeof when);
                      // A day to start from: tomorrow.
                      if (next === "day" && !day) setDay(localInput(Date.now() + 86_400_000).slice(0, 10));
                      setOwnTimes({});
                      submission.current = null;
                    }}
                    options={[
                      { value: "now", label: "Now" },
                      { value: "next", label: "Next free slot on each platform" },
                      { value: "day", label: "On a day" },
                    ]}
                  />
                </div>
                {when === "day" && (
                  <div className="publisher-field">
                    <Input
                      label="Day"
                      type="date"
                      value={day}
                      min={localInput(Date.now()).slice(0, 10)}
                      max={localInput(Date.now() + 6 * 86_400_000).slice(0, 10)}
                      disabled={busy || submitted}
                      onChange={(e) => {
                        setDay(e.target.value);
                        setOwnTimes({});
                        submission.current = null;
                      }}
                    />
                  </div>
                )}
                {!!plan.length && (
                  <fieldset className="publisher-schedule">
                    <legend>Publishes</legend>
                    {plan.map(({ platform, at }) => (
                      <Input
                        key={platform}
                        label={platformNames[platform]}
                        type="datetime-local"
                        value={at ? localInput(at) : ""}
                        min={localInput(Date.now())}
                        max={localInput(Date.now() + 7 * 86_400_000)}
                        disabled={busy || submitted}
                        onChange={(e) => {
                          const time = new Date(e.target.value).getTime();
                          setOwnTimes((times) => ({
                            ...times,
                            [platform]: Number.isFinite(time) ? time : undefined,
                          }));
                          submission.current = null;
                        }}
                      />
                    ))}
                  </fieldset>
                )}
                <Accordion
                  defaultOpen={-1}
                  items={[
                    {
                      title: "Preset settings",
                      content: (
                        <>
                          <div className="publisher-field">
                            <Input
                              label="Name"
                              value={preset.name}
                              maxLength={50}
                              onChange={(e) => updatePreset({ name: e.target.value })}
                            />
                          </div>
                          <div className="publisher-field">
                            <Textarea
                              label="Default caption"
                              rows={2}
                              value={preset.caption}
                              onChange={(e) => updatePreset({ caption: e.target.value.slice(0, 5000) })}
                            />
                          </div>
                          {!!preset.platforms.length && (
                            <fieldset className="publisher-metadata">
                              <legend>Photo metadata</legend>
                              {preset.platforms.map((p) => (
                                <Select
                                  key={p}
                                  label={platformNames[p]}
                                  value={preset.metadata[p]}
                                  onValueChange={(value) =>
                                    updatePreset({
                                      metadata: {
                                        ...preset.metadata,
                                        [p]: value as "remove-location" | "remove-all",
                                      },
                                    })
                                  }
                                  options={[
                                    { value: "remove-location", label: "Remove location" },
                                    { value: "remove-all", label: "Remove all" },
                                  ]}
                                />
                              ))}
                            </fieldset>
                          )}
                          <div className="publisher-actions">
                            <Button
                              variant="secondary"
                              disabled={busy || submitted || preferences.presets.length >= MAX_PRESETS}
                              onClick={() => {
                                const copy = { ...preset, id: crypto.randomUUID(), name: `${preset.name} copy` };
                                setPreferences((p) => ({ ...p, active: copy.id, presets: [...p.presets, copy] }));
                              }}
                            >
                              Duplicate
                            </Button>
                            <Button
                              variant="danger"
                              disabled={busy || submitted || preferences.presets.length === 1}
                              onClick={() =>
                                setPreferences((p) => {
                                  const remaining = p.presets.filter((v) => v.id !== preset.id);
                                  return { ...p, active: remaining[0].id, presets: remaining };
                                })
                              }
                            >
                              Delete
                            </Button>
                          </div>
                        </>
                      ),
                    },
                    // After the settings, so opening it never moves which one is open.
                    ...(when !== "now" && destinations.length
                      ? [
                          {
                            title: "Posting times",
                            content: (
                              <>
                                {destinations.map((platform) => {
                                  const times = postingTimes[platform];
                                  return (
                                    <fieldset key={platform} className="publisher-posting-times">
                                      <legend>{platformNames[platform]}</legend>
                                      <div className="publisher-span">
                                        <Input
                                          label="Times"
                                          key={times.times.join()}
                                          defaultValue={times.times.join(", ")}
                                          onBlur={(e) => {
                                            const parsed = parseTimes(e.target.value);
                                            if (parsed) updatePostingTimes(platform, { times: parsed });
                                            else {
                                              e.target.value = times.times.join(", ");
                                              setError(
                                                `Write ${platformNames[platform]}'s times as HH:MM, such as 9:00, 18:30.`,
                                              );
                                            }
                                          }}
                                        />
                                      </div>
                                      <Input
                                        label="Hours apart"
                                        type="number"
                                        min={0}
                                        max={168}
                                        value={times.minGapHours}
                                        onChange={(e) => {
                                          const hours = Number(e.target.value);
                                          if (Number.isFinite(hours) && hours >= 0 && hours <= 168)
                                            updatePostingTimes(platform, { minGapHours: hours });
                                        }}
                                      />
                                      <Input
                                        label="Per week"
                                        type="number"
                                        min={1}
                                        max={50}
                                        value={times.perWeek}
                                        onChange={(e) => {
                                          const count = Number(e.target.value);
                                          if (Number.isInteger(count) && count >= 1 && count <= 50)
                                            updatePostingTimes(platform, { perWeek: count });
                                        }}
                                      />
                                      <div
                                        className="publisher-days publisher-span"
                                        role="group"
                                        aria-label={`${platformNames[platform]} days`}
                                      >
                                        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((name, weekday) => (
                                          <Button
                                            key={name}
                                            size="sm"
                                            variant={times.days.includes(weekday) ? "primary" : "secondary"}
                                            aria-pressed={times.days.includes(weekday)}
                                            onClick={() =>
                                              updatePostingTimes(platform, {
                                                days: times.days.includes(weekday)
                                                  ? times.days.filter((d) => d !== weekday)
                                                  : [...times.days, weekday].sort(),
                                              })
                                            }
                                          >
                                            {name}
                                          </Button>
                                        ))}
                                      </div>
                                      <div className="publisher-span">
                                        <Input
                                          label="Time zone"
                                          key={times.timeZone}
                                          defaultValue={times.timeZone}
                                          placeholder="Yours"
                                          onBlur={(e) => {
                                            const zone = e.target.value.trim();
                                            if (!zone || validTimeZone(zone))
                                              updatePostingTimes(platform, { timeZone: zone });
                                            else {
                                              e.target.value = times.timeZone;
                                              setError(`${zone} isn't a time zone. Use one like America/New_York.`);
                                            }
                                          }}
                                        />
                                      </div>
                                    </fieldset>
                                  );
                                })}
                                <div className="publisher-actions">
                                  <Button variant="secondary" onClick={() => setPostingTimes(defaultSchedule())}>
                                    Reset to defaults
                                  </Button>
                                </div>
                              </>
                            ),
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
              {!!versions.length && (
                <div className="publisher-variants">
                  <Accordion
                    defaultOpen={-1}
                    items={[
                      {
                        title: "What each platform gets",
                        content: versions.map(({ platform, variant, issue }) => (
                          <section key={platform}>
                            <h3>
                              {platformNames[platform]}
                              {issue && <small> · {issue}</small>}
                            </h3>
                            {variant.title && <strong>{variant.title}</strong>}
                            <p>{variant.text || "—"}</p>
                            {platform === "xiaohongshu" && sentChineseVideo && (
                              <small>Video: the Chinese version</small>
                            )}
                            {sentCover && coverTargets.includes(platform) && (
                              <small>
                                Cover:{" "}
                                {platform === "xiaohongshu" && sendsZhCover
                                  ? "the same moment of the Chinese version"
                                  : "the one chosen above"}
                              </small>
                            )}
                            {sentLocation && locationTargets.includes(platform) && (
                              <small>Location: {sentLocation}</small>
                            )}
                            {!!variant.tags.length && (
                              <small>
                                {platform === "bluesky" || platform === "lens" ? "Hidden tags" : "Topics"}:{" "}
                                {variant.tags.map((tag) => `#${tag}`).join(" ")}
                              </small>
                            )}
                          </section>
                        )),
                      },
                    ]}
                  />
                </div>
              )}
            </div>
          </div>
        </>
      )}
      {/* Messages float at the bottom of the window, so they show beside whatever was just pressed. */}
      <Messages error={error} notice={notice} onError={() => setError("")} onNotice={() => setNotice("")} />
    </main>
  );
}
