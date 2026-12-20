// What a page reports about a view of it, checked, and what the Worker adds from the request before it's kept.

import { network } from "@/lib/visitors/durable";
import { isCloudNetwork, readAgent } from "./signals";

export const STATS_PATH = "/api/stats";
/** Allow a full view's worth of watches and clicks with up to 300 characters per destination. */
export const MAX_BEACON = 16 * 1024;
export const MAX_WATCHES = 20;
export const MAX_CLICKS = 20;
const DAY_SECONDS = 86_400;
/** A post a lifetime long is still a few thousand words; the cap only keeps a lie small. */
const MAX_WORDS = 200_000;

/** What can be played: a video, short or story from Bluesky, or a track from the music shelf. */
export const watchKinds = ["video", "short", "story", "track"] as const;
export type WatchKind = (typeof watchKinds)[number];
/** What a click is counted on. */
export type ClickKind = "project" | "outbound";

/** One video or track played during a view. */
export interface Watch {
  /** the Bluesky post's record key, or the track's slug */
  video: string;
  kind: WatchKind;
  /** seconds spent playing it, replays included */
  played: number;
  /** seconds of it seen at least once */
  covered: number;
  duration: number | null;
}

/** Clicks on one thing during a view, such as a project's link. */
export interface Click {
  kind: ClickKind;
  /** what was clicked, such as the project's name */
  target: string;
  count: number;
}

/** What a page sends when it opens, and again with what happened when it's left. */
export interface Beacon {
  view: string;
  visitor: string;
  path: string;
  /** where the browser came from, sent only with the first page it opened */
  referrer: string | null;
  /** utm_source, ref or via from the address it arrived at */
  campaign: string | null;
  /** utm_medium and utm_content from that address, sent with the campaign */
  medium: string | null;
  content: string | null;
  screen: string | null;
  timezone: string | null;
  language: string | null;
  languages: number;
  webdriver: boolean;
  /** the Bluesky handle the browser is signed in to comment with */
  bluesky: string | null;
  /** milliseconds the page was visible */
  seen: number;
  /** how far down it was scrolled, in percent */
  depth: number;
  /** milliseconds the page was visible with someone at it: each pause between touches counts up to half a minute */
  active: number;
  /** on a post, how far through its article the reader got, in percent; null on other pages */
  progress: number | null;
  /** on a post, how many words its article has */
  words: number | null;
  interacted: boolean;
  watches: Watch[];
  clicks: Click[];
}

/** A beacon with what the request says about where it came from, as the stats object keeps it. */
export interface Hit {
  at: number;
  view: string;
  visitor: string;
  path: string;
  source: string | null;
  /** the utm_medium and utm_content the landing address carried */
  medium: string | null;
  content: string | null;
  screen: string | null;
  timezone: string | null;
  language: string | null;
  bluesky: string | null;
  seen: number;
  depth: number;
  active: number;
  progress: number | null;
  words: number | null;
  interacted: boolean;
  watches: Watch[];
  clicks: Click[];
  country: string | null;
  region: string | null;
  city: string | null;
  /** the name of the network, such as "Comcast Cable" */
  network: string | null;
  browser: string | null;
  os: string | null;
  device: string | null;
  bot: string | null;
  cloud: boolean;
  /** a hash of the connection, to cap how much one network can send */
  address: string;
}

const ID = /^[A-Za-z0-9-]{8,64}$/;
const RKEY = /^[A-Za-z0-9._:~-]{1,64}$/;
const HANDLE = /^(?:[a-z0-9-]+\.)+[a-z0-9-]+$|^did:[a-z]+:[A-Za-z0-9._:%-]{1,200}$/i;

const text = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
function amount(value: unknown, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, 0), max) : 0;
}

function readWatch(value: unknown): Watch | null {
  if (!value || typeof value !== "object") return null;
  const watch = value as Record<string, unknown>;
  if (typeof watch.video !== "string" || !RKEY.test(watch.video)) return null;
  if (!watchKinds.includes(watch.kind as WatchKind)) return null;
  const duration = amount(watch.duration, DAY_SECONDS);
  return {
    video: watch.video,
    kind: watch.kind as WatchKind,
    played: Math.round(amount(watch.played, DAY_SECONDS) * 10) / 10,
    covered: Math.round(amount(watch.covered, DAY_SECONDS) * 10) / 10,
    duration: duration ? Math.round(duration * 10) / 10 : null,
  };
}

/** Keep just the external web address, without credentials, query parameters or a fragment. */
export function outboundTarget(href: string, host: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const destination = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !destination ||
    destination === host.toLowerCase().replace(/\.$/, "") ||
    destination === "kualta.dev" ||
    destination.endsWith(".kualta.dev") ||
    destination === "kualta.com" ||
    destination === "www.kualta.com"
  )
    return null;
  const target = url.origin + url.pathname;
  return target.length <= 300 ? target : null;
}

/**
 * The address a page should show once its view has been sent: the same path, query and fragment without the utm_
 * campaign tags its link carried, or null when there are none to take out. Other parameters keep their exact text.
 */
export function withoutCampaignTags(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const parts = url.search.slice(1).split("&");
  const kept = parts.filter((part) => !/^utm_/i.test(part));
  if (kept.length === parts.length) return null;
  const query = kept.filter(Boolean).join("&");
  return url.pathname + (query ? `?${query}` : "") + url.hash;
}

function readClick(value: unknown, host: string): Click | null {
  if (!value || typeof value !== "object") return null;
  const click = value as Record<string, unknown>;
  if (typeof click.target !== "string") return null;
  const count = Math.round(amount(click.count, 1000));
  if (!count) return null;
  if (click.kind === "project" && RKEY.test(click.target)) return { kind: "project", target: click.target, count };
  if (click.kind !== "outbound") return null;
  const target = outboundTarget(click.target, host);
  return target ? { kind: "outbound", target, count } : null;
}

/** A measure only some pages have: a number in range, or null. */
const optional = (value: unknown, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(amount(value, max)) : null;

/** The beacon in a body, or null for anything that isn't one. */
export function readBeacon(value: unknown, host = "kualta.dev"): Beacon | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.view !== "string" || !ID.test(body.view)) return null;
  if (typeof body.visitor !== "string" || !ID.test(body.visitor)) return null;
  if (typeof body.path !== "string" || !body.path.startsWith("/") || body.path.length > 300) return null;
  const bluesky = text(body.bluesky, 253);
  return {
    view: body.view,
    visitor: body.visitor,
    path: body.path.replace(/[?#].*$/, "") || "/",
    referrer: text(body.referrer, 500),
    campaign: text(body.campaign, 60),
    medium: text(body.medium, 60),
    content: text(body.content, 100),
    screen: typeof body.screen === "string" && /^\d{1,5}x\d{1,5}$/.test(body.screen) ? body.screen : null,
    timezone: text(body.timezone, 60),
    language: text(body.language, 35),
    languages: Math.round(amount(body.languages, 100)),
    webdriver: body.webdriver === true,
    bluesky: bluesky && HANDLE.test(bluesky) ? bluesky.toLowerCase() : null,
    seen: Math.round(amount(body.seen, DAY_SECONDS * 1000)),
    depth: Math.round(amount(body.depth, 100)),
    active: Math.round(amount(body.active, DAY_SECONDS * 1000)),
    progress: optional(body.progress, 100),
    words: optional(body.words, MAX_WORDS),
    interacted: body.interacted === true,
    watches: (Array.isArray(body.watches) ? body.watches.slice(0, MAX_WATCHES) : [])
      .map(readWatch)
      .filter((watch): watch is Watch => watch !== null),
    clicks: (Array.isArray(body.clicks) ? body.clicks.slice(0, MAX_CLICKS) : [])
      .map((click) => readClick(click, host))
      .filter((click): click is Click => click !== null),
  };
}

/** Link shorteners and redirectors, by the site they stand for. */
const REDIRECTORS: Record<string, string> = {
  "t.co": "x.com",
  "twitter.com": "x.com",
  "l.instagram.com": "instagram.com",
  "l.facebook.com": "facebook.com",
  "lm.facebook.com": "facebook.com",
  "m.facebook.com": "facebook.com",
  "l.threads.net": "threads.net",
  "out.reddit.com": "reddit.com",
  "old.reddit.com": "reddit.com",
  "go.bsky.app": "bsky.app",
  "m.youtube.com": "youtube.com",
  "com.google.android.gm": "Gmail",
  "com.google.android.googlequicksearchbox": "google.com",
};

/**
 * Where a visit came from: the campaign its link was tagged with, or the site that sent it there. A page of the site
 * itself, or of the host it's on, is no source.
 */
export function sourceOf(referrer: string | null, campaign: string | null, host: string): string | null {
  if (campaign) return campaign.toLowerCase();
  if (!referrer) return null;
  let from: string;
  try {
    from = new URL(referrer).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
  const own = host.toLowerCase().replace(/^www\./, "");
  if (!from || from === own || from === "kualta.dev" || from.endsWith(".kualta.dev")) return null;
  if (/^(?:[a-z]+\.)?google\.[a-z.]+$/.test(from)) return "google.com";
  return REDIRECTORS[from] ?? from;
}

/** The bot a beacon gives itself away as, from its user agent or how its browser is driven. */
function botOf(agentBot: string | null, beacon: Beacon): string | null {
  if (agentBot) return agentBot;
  if (beacon.webdriver) return "Automated browser";
  if (beacon.languages === 0) return "No languages";
  if (beacon.screen === "0x0") return "No screen";
  return null;
}

async function addressHash(address: string | null): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`stats:${network(address)}`));
  return [...new Uint8Array(digest).slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** What Cloudflare tells the Worker about a request's origin; empty off Cloudflare. */
export interface RequestPlace {
  country?: unknown;
  region?: unknown;
  city?: unknown;
  asn?: unknown;
  asOrganization?: unknown;
}

export async function hitFrom(request: Request, beacon: Beacon, at = Date.now()): Promise<Hit> {
  const place = ((request as { cf?: RequestPlace }).cf ?? {}) as RequestPlace;
  const agent = readAgent(request.headers.get("User-Agent"));
  const asn = typeof place.asn === "number" ? place.asn : null;
  const organization = text(place.asOrganization, 80);
  const country = text(place.country, 2);
  return {
    at,
    view: beacon.view,
    visitor: beacon.visitor,
    path: beacon.path,
    source: sourceOf(beacon.referrer, beacon.campaign, new URL(request.url).hostname),
    medium: beacon.medium?.toLowerCase() ?? null,
    content: beacon.content,
    screen: beacon.screen,
    timezone: beacon.timezone,
    language: beacon.language,
    bluesky: beacon.bluesky,
    seen: beacon.seen,
    depth: beacon.depth,
    active: beacon.active,
    progress: beacon.progress,
    words: beacon.words,
    interacted: beacon.interacted,
    watches: beacon.watches,
    clicks: beacon.clicks,
    // "T1" is Tor, and "XX" no country at all
    country: country && /^[A-Z]{2}$/.test(country) && country !== "XX" ? country : null,
    region: text(place.region, 80),
    city: text(place.city, 80),
    network: organization,
    browser: agent.browser,
    os: agent.os,
    device: agent.device,
    bot: botOf(agent.bot, beacon),
    cloud: isCloudNetwork(asn, organization),
    address: await addressHash(request.headers.get("CF-Connecting-IP")),
  };
}
