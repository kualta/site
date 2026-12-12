// The Site tab's mocked stats: a month of visitors to kualta.dev, people and bots, what they opened, read, watched,
// listened to and clicked.
import { bucketStarts, periodStart, readSiteQuery, trafficVerdicts } from "@/lib/stats/dashboard";

const HOUR = 3_600_000;
const now = Date.now();

/** The same small wave of visits every run, so captures compare. */
const wave = (index, base, swing) => Math.max(0, Math.round(base + swing * Math.sin(index * 1.7) + (index % 5)));

export const SITE_VIDEO = "3lsitevideo1";
const STORY = "3lsitestory1";
const videos = [
  {
    video: SITE_VIDEO,
    kind: "video",
    plays: 41,
    viewers: 33,
    played: 5_412,
    completion: 0.62,
    title: "Grading log footage on a laptop",
  },
  {
    video: "3lsiteshort1",
    kind: "short",
    plays: 58,
    viewers: 29,
    played: 1_940,
    completion: 0.88,
    title: "Snow on the balcony",
  },
  { video: STORY, kind: "story", plays: 12, viewers: 11, played: 96, completion: 0.94, title: "Story, Nov 28" },
  { video: "3lsitevideo2", kind: "video", plays: 7, viewers: 6, played: 840, completion: null },
];

export const SITE_POST = "/posts/fair-play";
const posts = [
  { path: SITE_POST, views: 33, reads: 21, readers: 19, active: 204_000, progress: 81, title: "Fair play" },
  {
    path: "/posts/parochial-problems",
    views: 18,
    reads: 9,
    readers: 9,
    active: 151_000,
    progress: 64,
    title: "Parochial problems",
  },
  { path: "/posts/gone", views: 2, reads: 0, readers: 0, active: 4_000, progress: 12 },
];
const tracks = [
  {
    track: "rises-the-moon",
    listeners: 22,
    played: 9_120,
    completion: 0.71,
    title: "rises the moon",
    artist: "kualta",
  },
  { track: "dreaming", listeners: 16, played: 5_190, completion: 0.48, title: "dreaming", artist: "kualta" },
];
const projects = [
  { project: "fuji", clicks: 14, visitors: 11, name: "fuji" },
  { project: "bad-art", clicks: 9, visitors: 6, name: "bad art" },
  { project: "cage", clicks: 4, visitors: 4, name: "cage" },
];
const destination = "https://github.com/kualta/site";

const base = {
  region: null,
  network: "Deutsche Telekom AG",
  language: "en-US",
  timezone: "Europe/Berlin",
  screen: "1512x982",
  source: null,
  bluesky: null,
  reason: null,
  reads: 0,
  videos: 0,
  played: 0,
  listened: 0,
  clicks: 0,
  outboundClicks: 0,
};
export const SITE_PERSON = "visitor-site-0001";
const visitors = [
  {
    ...base,
    id: SITE_PERSON,
    firstAt: now - 6 * 24 * HOUR,
    lastAt: now - 4 * 60_000,
    country: "DE",
    region: "Berlin",
    city: "Berlin",
    browser: "Safari",
    os: "iOS",
    device: "phone",
    screen: "393x852",
    source: "bsky.app",
    bluesky: "someone.bsky.social",
    verdict: "person",
    views: 6,
    pages: 4,
    reads: 1,
    videos: 2,
    played: 214,
    listened: 312,
    clicks: 2,
    outboundClicks: 1,
    lastPath: `/videos/${SITE_VIDEO}`,
  },
  {
    ...base,
    id: "visitor-site-0002",
    firstAt: now - 3 * HOUR,
    lastAt: now - 40 * 60_000,
    country: "JP",
    city: "Tokyo",
    network: "NTT Communications",
    timezone: "Asia/Tokyo",
    language: "ja-JP",
    browser: "Instagram",
    os: "iOS",
    device: "phone",
    source: "instagram.com",
    verdict: "person",
    views: 2,
    pages: 2,
    listened: 420,
    lastPath: "/music",
  },
  {
    ...base,
    id: "visitor-site-0003",
    firstAt: now - 2 * 24 * HOUR,
    lastAt: now - 5 * HOUR,
    country: "US",
    region: "California",
    city: "San Francisco",
    network: "M247 Europe SRL",
    timezone: "America/Los_Angeles",
    browser: "Firefox",
    os: "macOS",
    device: "desktop",
    source: "news.ycombinator.com",
    verdict: "person",
    reason: "VPN or cloud network",
    views: 3,
    pages: 3,
    reads: 1,
    videos: 1,
    played: 61,
    lastPath: "/posts/fair-play",
  },
  {
    ...base,
    id: "visitor-site-0004",
    firstAt: now - 26 * HOUR,
    lastAt: now - 26 * HOUR,
    country: "GB",
    city: "London",
    network: "British Telecommunications PLC",
    browser: "Chrome",
    os: "Android",
    device: "phone",
    source: "x.com",
    verdict: "unsure",
    reason: "Never interacted",
    views: 1,
    pages: 1,
    lastPath: "/",
  },
  {
    ...base,
    id: "visitor-site-0005",
    firstAt: now - 9 * 24 * HOUR,
    lastAt: now - 2 * HOUR,
    country: "US",
    city: "Council Bluffs",
    network: "Google LLC",
    browser: "Chrome",
    os: "Linux",
    device: "desktop",
    verdict: "bot",
    reason: "Google",
    views: 48,
    pages: 31,
    lastPath: "/posts",
  },
  {
    ...base,
    id: "visitor-site-0006",
    firstAt: now - 4 * 24 * HOUR,
    lastAt: now - 7 * HOUR,
    country: "DE",
    city: "Falkenstein",
    network: "Hetzner Online GmbH",
    browser: "Chrome",
    os: "Linux",
    device: "desktop",
    verdict: "bot",
    reason: "Cloud network, never interacted",
    views: 12,
    pages: 12,
    lastPath: "/videos",
  },
];

/** The dashboard for a query, as the stats object would answer it. */
export function siteBoard(params) {
  const query = readSiteQuery(params);
  const shown = trafficVerdicts[query.traffic];
  const since = periodStart(now, query.days, query.offset);
  const series = bucketStarts(since, now, query.days, query.offset).map((at, index) => {
    const person = query.days === 1 ? wave(index, 3, 3) : wave(index, 24, 14);
    const unsure = Math.round(person / 4);
    const bot = query.days === 1 ? wave(index + 3, 9, 6) : wave(index + 3, 70, 40);
    return {
      at,
      visitors: { person, unsure, bot },
      views: { person: person * 3, unsure, bot: bot * 4 },
    };
  });
  const total = (key, verdict) => series.reduce((sum, bucket) => sum + bucket[key][verdict], 0);
  const totals = {
    visitors: {
      person: total("visitors", "person"),
      unsure: total("visitors", "unsure"),
      bot: total("visitors", "bot"),
    },
    views: { person: total("views", "person"), unsure: total("views", "unsure"), bot: total("views", "bot") },
  };
  const people = shown.includes("person");
  const listed = visitors.filter((visitor) => {
    if (!shown.includes(visitor.verdict) || visitor.lastAt < since) return false;
    const filter = query.filter;
    if (!filter) return true;
    if (filter.kind === "page") return visitor.lastPath === filter.value || visitor.id === SITE_PERSON;
    if (filter.kind === "video") return visitor.videos > 0;
    if (filter.kind === "read") return visitor.reads > 0;
    if (filter.kind === "track") return visitor.listened > 0;
    if (filter.kind === "project") return visitor.clicks > 0;
    if (filter.kind === "outbound") return visitor.outboundClicks > 0 && filter.value === destination;
    if (filter.kind === "source") return visitor.source === filter.value;
    return (visitor.country ?? "unknown") === filter.value;
  });
  const bots = shown.includes("bot") && !people;
  return {
    since,
    until: now,
    totals,
    reading: people ? { reads: 46, readers: 41, active: 9_420_000 } : { reads: 0, readers: 0, active: 0 },
    watching: people ? { plays: 118, viewers: 71, played: 8_288 } : { plays: 0, viewers: 0, played: 0 },
    listening: people ? { listeners: 38, played: 14_310 } : { listeners: 0, played: 0 },
    clicking: people ? { clicks: 27, visitors: 19 } : { clicks: 0, visitors: 0 },
    posts: people ? posts : [],
    tracks: people ? tracks : [],
    projects: people ? projects : [],
    outbound: people ? [{ target: destination, clicks: 12, visitors: 9 }] : [],
    series,
    pages: bots
      ? [
          { path: "/posts", views: 212, visitors: 40, seen: 0 },
          { path: "/videos", views: 96, visitors: 22, seen: 0 },
          { path: "/rss.xml", views: 71, visitors: 9, seen: 0 },
        ]
      : [
          { path: "/", views: 412, visitors: 288, seen: 21_000 },
          { path: "/videos", views: 160, visitors: 97, seen: 48_000 },
          { path: `/videos/${SITE_VIDEO}`, views: 74, visitors: 51, seen: 131_000 },
          { path: "/music", views: 58, visitors: 40, seen: 95_000 },
          { path: "/posts/fair-play", views: 33, visitors: 30, seen: 204_000 },
          {
            path: "/a-very/long/path/that-someone-linked/with-every-word-of-a-post-title-in-it",
            views: 2,
            visitors: 2,
            seen: 3_000,
          },
        ],
    videos: people ? videos : [],
    sources: bots
      ? []
      : [
          { value: "bsky.app", visitors: 64 },
          { value: "instagram.com", visitors: 41 },
          { value: "x.com", visitors: 22 },
          { value: "news.ycombinator.com", visitors: 9 },
          { value: "newsletter", visitors: 7 },
        ],
    countries: bots
      ? [
          { value: "US", visitors: 31 },
          { value: "DE", visitors: 12 },
        ]
      : [
          { value: "DE", visitors: 120 },
          { value: "US", visitors: 88 },
          { value: "JP", visitors: 31 },
          { value: "GB", visitors: 20 },
          { value: "", visitors: 3 },
        ],
    visitors: listed,
    next: null,
    budget: { written: 1_240, limit: 30_000 },
  };
}

/** One visitor's pages and videos, latest first. */
export function siteVisitor(id) {
  const visitor = visitors.find((item) => item.id === id);
  if (!visitor) return null;
  const views = [
    {
      id: "view-site-0004",
      at: visitor.lastAt,
      path: `/videos/${SITE_VIDEO}`,
      source: null,
      seen: 182_000,
      depth: 100,
    },
    { id: "view-site-0003", at: visitor.lastAt - 5 * 60_000, path: "/projects", source: null, seen: 34_000, depth: 64 },
    {
      id: "view-site-0005",
      at: visitor.lastAt - 2 * 24 * HOUR,
      path: SITE_POST,
      source: null,
      seen: 260_000,
      depth: 88,
      active: 192_000,
      progress: 96,
      read: true,
      title: posts[0].title,
    },
    {
      id: "view-site-0002",
      at: visitor.lastAt - 3 * 24 * HOUR,
      path: "/stories",
      source: null,
      seen: 41_000,
      depth: 100,
    },
    { id: "view-site-0001", at: visitor.firstAt, path: "/", source: visitor.source, seen: 12_000, depth: 38 },
  ];
  const watches = [
    {
      view: "view-site-0004",
      video: SITE_VIDEO,
      kind: "video",
      at: visitor.lastAt,
      played: 160,
      covered: 118,
      duration: 190,
      title: videos[0].title,
    },
    {
      view: "view-site-0002",
      video: STORY,
      kind: "story",
      at: visitor.lastAt - 3 * 24 * HOUR,
      played: 8,
      covered: 8,
      duration: 8,
      title: videos[2].title,
    },
    {
      view: "view-site-0005",
      video: "rises-the-moon",
      kind: "track",
      at: visitor.lastAt - 2 * 24 * HOUR,
      played: 130,
      covered: 130,
      duration: 214,
      title: "rises the moon",
    },
  ];
  const clicks = [
    { view: "view-site-0001", kind: "outbound", target: destination, at: visitor.firstAt, count: 1 },
    {
      view: "view-site-0003",
      kind: "project",
      target: "bad-art",
      at: visitor.lastAt - 5 * 60_000,
      count: 2,
      name: "bad art",
    },
  ];
  return {
    visitor: { ...visitor, views: views.length, pages: 5, lastPath: views[0].path },
    views: views.map((view) => ({ active: 0, progress: null, read: false, ...view })),
    watches,
    clicks,
  };
}
