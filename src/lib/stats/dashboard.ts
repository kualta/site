// The Site tab's contract: what it asks the stats object for, what comes back, and how its view lives in the address.

import type { WatchKind } from "./hit";
import type { Verdict } from "./signals";

export const DAY_MS = 86_400_000;
/** Days the tab reaches back. */
export const siteDays = [1, 7, 30, 90] as const;
export const traffics = ["people", "unsure", "bots", "all"] as const;
export type Traffic = (typeof traffics)[number];
export const trafficVerdicts: Record<Traffic, Verdict[]> = {
  people: ["person"],
  unsure: ["unsure"],
  bots: ["bot"],
  all: ["person", "unsure", "bot"],
};
/** People in ink, then each step further from a person a step fainter, stacked in that order from the axis up. */
export const verdictColors: Record<Verdict, string> = {
  person: "var(--publisher-ink)",
  unsure: "var(--publisher-muted)",
  bot: "var(--publisher-edge)",
};
export const verdictNames: Record<Verdict, string> = { person: "People", unsure: "Unsure", bot: "Bots" };
export const filterKinds = ["page", "video", "source", "country"] as const;
export type FilterKind = (typeof filterKinds)[number];
/** Narrows the visitors list to who opened a page, watched a video, came from a source or a country. */
export interface Filter {
  kind: FilterKind;
  value: string;
}

/** Everything the Site tab shows, kept in its address. */
export interface SiteView {
  days: number;
  traffic: Traffic;
  filter: Filter | null;
  /** the visitor whose visits are open */
  visitor: string | null;
}
export const defaultSiteView: SiteView = { days: 30, traffic: "people", filter: null, visitor: null };

const ID = /^[A-Za-z0-9-]{8,64}$/;
function readFilter(params: URLSearchParams): Filter | null {
  for (const kind of filterKinds) {
    const value = params.get(kind)?.trim();
    if (value && value.length <= 300) return { kind, value };
  }
  return null;
}

export function readSiteView(search: string): SiteView {
  const params = new URLSearchParams(search);
  const days = Number(params.get("days"));
  const traffic = params.get("traffic") as Traffic;
  const visitor = params.get("visitor");
  return {
    days: (siteDays as readonly number[]).includes(days) ? days : defaultSiteView.days,
    traffic: traffics.includes(traffic) ? traffic : defaultSiteView.traffic,
    filter: readFilter(params),
    visitor: visitor && ID.test(visitor) ? visitor : null,
  };
}

/** The address's query for a view, leaving out whatever is the default. */
export function writeSiteView(view: SiteView): string {
  const params = new URLSearchParams();
  if (view.days !== defaultSiteView.days) params.set("days", String(view.days));
  if (view.traffic !== defaultSiteView.traffic) params.set("traffic", view.traffic);
  if (view.filter) params.set(view.filter.kind, view.filter.value);
  if (view.visitor) params.set("visitor", view.visitor);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** What the tab asks the stats object for. */
export interface SiteQuery {
  days: number;
  traffic: Traffic;
  filter: Filter | null;
  /** minutes the viewer's clock is ahead of UTC, so days start at their midnight */
  offset: number;
  /** the visitors list's next page, after this cursor */
  before: string | null;
}

export function readSiteQuery(params: URLSearchParams): SiteQuery | null {
  const view = readSiteView(params.toString());
  const offset = Number(params.get("offset") ?? 0);
  if (!Number.isInteger(offset) || Math.abs(offset) > 14 * 60) return null;
  const before = params.get("before");
  return {
    days: view.days,
    traffic: view.traffic,
    filter: view.filter,
    offset,
    before: before && /^\d{1,15}:[A-Za-z0-9-]{8,64}$/.test(before) ? before : null,
  };
}

export function writeSiteQuery(query: SiteQuery): string {
  const params = new URLSearchParams({
    days: String(query.days),
    traffic: query.traffic,
    offset: String(query.offset),
  });
  if (query.filter) params.set(query.filter.kind, query.filter.value);
  if (query.before) params.set("before", query.before);
  return params.toString();
}

/** The first moment the period covers: midnight on the viewer's clock, `days - 1` days before today. */
export function periodStart(now: number, days: number, offset: number): number {
  const shift = offset * 60_000;
  return (Math.floor((now + shift) / DAY_MS) - (days - 1)) * DAY_MS - shift;
}

export const HOUR_MS = 3_600_000;
/** A day's period is drawn by the hour, a longer one by the day. */
export const bucketSize = (days: number) => (days === 1 ? HOUR_MS : DAY_MS);

/** The starts of the hours or days a period is drawn in, on the viewer's clock, the current one last. */
export function bucketStarts(since: number, now: number, days: number, offset: number): number[] {
  const size = bucketSize(days);
  const shift = offset * 60_000;
  const starts: number[] = [];
  for (let bucket = Math.floor((since + shift) / size); bucket <= Math.floor((now + shift) / size); bucket++)
    starts.push(bucket * size - shift);
  return starts;
}

export type Counts = Record<Verdict, number>;

export interface SiteBucket {
  /** when the hour or day starts */
  at: number;
  /** unique visitors in it */
  visitors: Counts;
  views: Counts;
}
export interface SitePage {
  path: string;
  views: number;
  visitors: number;
  /** average milliseconds the page was visible */
  seen: number;
}
export interface SiteVideo {
  video: string;
  kind: WatchKind;
  plays: number;
  viewers: number;
  /** seconds played, all viewers together */
  played: number;
  /** the average share of the video each play saw, 0–1, or null without its length */
  completion: number | null;
  /** filled in from the video library by the API */
  title?: string;
  thumbnail?: string;
}
export interface SiteCount {
  value: string;
  visitors: number;
}
export interface SiteVisitor {
  id: string;
  firstAt: number;
  lastAt: number;
  country: string | null;
  region: string | null;
  city: string | null;
  network: string | null;
  browser: string | null;
  os: string | null;
  device: string | null;
  language: string | null;
  timezone: string | null;
  screen: string | null;
  source: string | null;
  bluesky: string | null;
  verdict: Verdict;
  reason: string | null;
  /** in the period */
  views: number;
  pages: number;
  videos: number;
  played: number;
  /** the latest page they opened in the period */
  lastPath: string | null;
}
export interface SiteDashboard {
  since: number;
  until: number;
  /** every kind of traffic, whatever the view shows, so what was left out can be said */
  totals: { visitors: Counts; views: Counts };
  watching: { plays: number; viewers: number; played: number };
  /** by the hour for a day, by the day for longer */
  series: SiteBucket[];
  pages: SitePage[];
  videos: SiteVideo[];
  sources: SiteCount[];
  countries: SiteCount[];
  visitors: SiteVisitor[];
  next: string | null;
  /** rows written today, against the most the object writes in a day */
  budget: { written: number; limit: number };
}

export interface VisitorView {
  id: string;
  at: number;
  path: string;
  source: string | null;
  seen: number;
  depth: number;
}
export interface VisitorWatch {
  view: string;
  video: string;
  kind: WatchKind;
  at: number;
  played: number;
  covered: number;
  duration: number | null;
  title?: string;
  thumbnail?: string;
}
export interface VisitorDetail {
  visitor: SiteVisitor;
  views: VisitorView[];
  watches: VisitorWatch[];
}

export const zeroCounts = (): Counts => ({ person: 0, unsure: 0, bot: 0 });
