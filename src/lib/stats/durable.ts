// Who looked at what on the site. One object keeps every page view, the videos and music played during it, the
// projects and outbound links clicked, and each visitor's verdict, person or bot, in its own SQLite database, so the stats never spend
// the newsletter database's reads.

import {
  bucketSize,
  bucketStarts,
  type Counts,
  type Filter,
  periodStart,
  type SiteDashboard,
  type SiteQuery,
  type SiteVisitor,
  trafficVerdicts,
  type VisitorDetail,
  zeroCounts,
} from "./dashboard";
import { type ClickKind, type Hit, MAX_BEACON, hitFrom, readBeacon } from "./hit";
import { classify, type Verdict, verdicts } from "./signals";

type SqlValue = string | number | null | ArrayBuffer;
type Row = Record<string, SqlValue>;
/** The slice of the runtime's SQL storage this object uses; the project does not load workers-types. */
export interface StatsCursor {
  toArray(): Row[];
  readonly rowsWritten: number;
}
export interface StatsStorage {
  sql: { exec(query: string, ...bindings: unknown[]): StatsCursor };
  transactionSync<T>(work: () => T): T;
}
export interface StatsState {
  storage: StatsStorage;
}
export interface StatsNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

/**
 * Rows the object writes in a UTC day at most. Every SQLite Durable Object on the account shares 100,000 a day on the
 * free plan, and the activity cache needs its share; past this the day's later visits go uncounted instead.
 */
export const DAILY_WRITES = 30_000;
/** Beacons one network can send in a window: a person reading quickly sends a few a minute. */
const PER_NETWORK = 240;
const NETWORK_WINDOW = 10 * 60_000;
/** The dashboard is read again at most this often. */
const CACHE_MS = 60_000;
const LIST_SIZE = 40;
const TOP = 25;

/**
 * A view read its post when it got to the end, 90% through, after at least half a minute at it, or, for a short post,
 * a quarter of the time it takes to read at 238 words a minute. Skimming to the bottom doesn't count.
 */
export const READ = "(progress >= 90 AND active >= min(30000, coalesce(words, 0) * 15000 / 238))";

/** The first version's tables. A database from before a later version is brought up to it by MIGRATIONS. */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS visitors (
    id TEXT PRIMARY KEY,
    first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    country TEXT, region TEXT, city TEXT, network TEXT,
    browser TEXT, os TEXT, device TEXT,
    language TEXT, timezone TEXT, screen TEXT,
    source TEXT,
    bluesky TEXT,
    bot TEXT,
    cloud INTEGER NOT NULL DEFAULT 0,
    interacted INTEGER NOT NULL DEFAULT 0,
    verdict TEXT NOT NULL,
    reason TEXT
  ) WITHOUT ROWID`,
  "CREATE INDEX IF NOT EXISTS visitors_seen ON visitors (last_at)",
  `CREATE TABLE IF NOT EXISTS views (
    id TEXT PRIMARY KEY,
    visitor TEXT NOT NULL,
    at INTEGER NOT NULL,
    path TEXT NOT NULL,
    source TEXT,
    verdict TEXT NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0,
    depth INTEGER NOT NULL DEFAULT 0,
    interacted INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID`,
  "CREATE INDEX IF NOT EXISTS views_at ON views (at)",
  "CREATE INDEX IF NOT EXISTS views_visitor ON views (visitor, at)",
  `CREATE TABLE IF NOT EXISTS watches (
    view TEXT NOT NULL,
    video TEXT NOT NULL,
    kind TEXT NOT NULL,
    visitor TEXT NOT NULL,
    at INTEGER NOT NULL,
    verdict TEXT NOT NULL,
    played REAL NOT NULL,
    covered REAL NOT NULL,
    duration REAL,
    PRIMARY KEY (view, video)
  ) WITHOUT ROWID`,
  "CREATE INDEX IF NOT EXISTS watches_at ON watches (at)",
  "CREATE INDEX IF NOT EXISTS watches_visitor ON watches (visitor, at)",
  "CREATE TABLE IF NOT EXISTS budget (day TEXT PRIMARY KEY, written INTEGER NOT NULL) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL) WITHOUT ROWID",
];
/** What each version adds to the one before it. */
const MIGRATIONS: Record<number, string[]> = {
  // reading time and how far through a post, and clicks on projects
  2: [
    "ALTER TABLE views ADD COLUMN active INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE views ADD COLUMN progress INTEGER",
    "ALTER TABLE views ADD COLUMN words INTEGER",
    `CREATE TABLE clicks (
      view TEXT NOT NULL,
      kind TEXT NOT NULL,
      target TEXT NOT NULL,
      visitor TEXT NOT NULL,
      at INTEGER NOT NULL,
      verdict TEXT NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (view, kind, target)
    ) WITHOUT ROWID`,
    "CREATE INDEX clicks_at ON clicks (at)",
    "CREATE INDEX clicks_visitor ON clicks (visitor, at)",
  ],
  // the utm_medium and utm_content a landing page's address carried
  3: ["ALTER TABLE views ADD COLUMN medium TEXT", "ALTER TABLE views ADD COLUMN content TEXT"],
};
export const SCHEMA_VERSION = Math.max(...Object.keys(MIGRATIONS).map(Number));

const utcDay = (at: number) => new Date(at).toISOString().slice(0, 10);
const num = (value: SqlValue | undefined) => (typeof value === "number" ? value : Number(value ?? 0) || 0);
const str = (value: SqlValue | undefined) => (typeof value === "string" ? value : null);
const asVerdict = (value: SqlValue | undefined): Verdict =>
  verdicts.includes(value as Verdict) ? (value as Verdict) : "unsure";
const marks = (count: number) => Array(count).fill("?").join(", ");
const share = (value: SqlValue | undefined) => (value === null || value === undefined ? null : num(value));

export type Recorded = "kept" | "limited" | "full";

export class SiteStats {
  private readonly storage: StatsStorage;
  private readonly cache = new Map<string, { at: number; data: unknown }>();
  private readonly senders = new Map<string, { since: number; count: number }>();

  constructor(ctx: StatsState, _env?: unknown) {
    this.storage = ctx.storage;
    for (const statement of SCHEMA) this.storage.sql.exec(statement);
    this.migrate();
  }

  /** Brings a database from an earlier version up to this one, a version at a time. */
  private migrate() {
    const version = num(this.rows("SELECT value FROM meta WHERE key = 'schema'")[0]?.value) || 1;
    if (version >= SCHEMA_VERSION) return;
    this.storage.transactionSync(() => {
      for (let next = version + 1; next <= SCHEMA_VERSION; next++)
        for (const statement of MIGRATIONS[next] ?? []) this.storage.sql.exec(statement);
      this.storage.sql.exec(
        "INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        SCHEMA_VERSION,
      );
    });
  }

  private rows(query: string, ...bindings: unknown[]): Row[] {
    return this.storage.sql.exec(query, ...bindings).toArray();
  }

  /** Runs a write and says how many rows it wrote. */
  private write(query: string, ...bindings: unknown[]): number {
    const cursor = this.storage.sql.exec(query, ...bindings);
    cursor.toArray();
    return cursor.rowsWritten;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/hit" && request.method === "POST") {
      const hit = (await request.json()) as Hit;
      return Response.json({ recorded: this.record(hit) });
    }
    if (url.pathname === "/dashboard") {
      const query = (await request.json()) as SiteQuery & { now?: number };
      return Response.json(this.dashboard(query, query.now));
    }
    if (url.pathname === "/visitor") {
      const { id } = (await request.json()) as { id: string };
      const detail = this.visitor(id);
      return detail ? Response.json(detail) : Response.json({ error: "No such visitor" }, { status: 404 });
    }
    return new Response("Not found", { status: 404 });
  }

  /** Whether one network has sent more than its share lately; forgotten when the object sleeps, which only resets it. */
  private limited(address: string, at: number): boolean {
    const seen = this.senders.get(address);
    if (!seen || at - seen.since > NETWORK_WINDOW) {
      if (this.senders.size > 5_000) this.senders.clear();
      this.senders.set(address, { since: at, count: 1 });
      return false;
    }
    seen.count += 1;
    return seen.count > PER_NETWORK;
  }

  record(hit: Hit): Recorded {
    const day = utcDay(hit.at);
    const spent = num(this.rows("SELECT written FROM budget WHERE day = ?", day)[0]?.written);
    if (spent >= DAILY_WRITES) return "full";
    if (this.limited(hit.address, hit.at)) return "limited";
    this.storage.transactionSync(() => {
      const known = this.rows("SELECT bot, cloud, interacted, verdict FROM visitors WHERE id = ?", hit.visitor)[0];
      const bot = str(known?.bot) ?? hit.bot;
      const cloud = Boolean(num(known?.cloud)) || hit.cloud;
      const interacted = Boolean(num(known?.interacted)) || hit.interacted;
      const { verdict, reason } = classify({ bot, cloud, interacted });
      let written = this.write(
        `INSERT INTO visitors (id, first_at, last_at, country, region, city, network, browser, os, device,
           language, timezone, screen, source, bluesky, bot, cloud, interacted, verdict, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           last_at = max(last_at, excluded.last_at),
           country = excluded.country, region = excluded.region, city = excluded.city, network = excluded.network,
           browser = excluded.browser, os = excluded.os, device = excluded.device,
           language = coalesce(excluded.language, language), timezone = coalesce(excluded.timezone, timezone),
           screen = coalesce(excluded.screen, screen), source = coalesce(source, excluded.source),
           bluesky = coalesce(excluded.bluesky, bluesky), bot = excluded.bot, cloud = excluded.cloud,
           interacted = excluded.interacted, verdict = excluded.verdict, reason = excluded.reason`,
        hit.visitor,
        hit.at,
        hit.at,
        hit.country,
        hit.region,
        hit.city,
        hit.network,
        hit.browser,
        hit.os,
        hit.device,
        hit.language,
        hit.timezone,
        hit.screen,
        hit.source,
        hit.bluesky,
        bot,
        Number(cloud),
        Number(interacted),
        verdict,
        reason,
      );
      // Leaving a page sends its view again with what happened on it; the larger of each is the truth. SQLite's max()
      // is null if either side is, so a post's progress takes whichever side has one.
      written += this.write(
        `INSERT INTO views (id, visitor, at, path, source, medium, content, verdict, seen, depth, active, progress, words,
           interacted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           seen = max(seen, excluded.seen), depth = max(depth, excluded.depth), active = max(active, excluded.active),
           progress = max(coalesce(progress, excluded.progress), coalesce(excluded.progress, progress)),
           words = coalesce(excluded.words, words),
           interacted = max(interacted, excluded.interacted), verdict = excluded.verdict
         WHERE visitor = excluded.visitor`,
        hit.view,
        hit.visitor,
        hit.at,
        hit.path,
        hit.source,
        hit.medium ?? null,
        hit.content ?? null,
        verdict,
        hit.seen,
        hit.depth,
        hit.active,
        hit.progress,
        hit.words,
        Number(hit.interacted),
      );
      for (const watch of hit.watches) {
        if (!watch.played && !watch.covered) continue;
        written += this.write(
          `INSERT INTO watches (view, video, kind, visitor, at, verdict, played, covered, duration)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (view, video) DO UPDATE SET
             played = max(played, excluded.played), covered = max(covered, excluded.covered),
             duration = coalesce(excluded.duration, duration), verdict = excluded.verdict
           WHERE visitor = excluded.visitor`,
          hit.view,
          watch.video,
          watch.kind,
          hit.visitor,
          hit.at,
          verdict,
          watch.played,
          watch.covered,
          watch.duration,
        );
      }
      for (const click of hit.clicks)
        written += this.write(
          `INSERT INTO clicks (view, kind, target, visitor, at, verdict, count) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (view, kind, target) DO UPDATE SET count = max(count, excluded.count), verdict = excluded.verdict
           WHERE visitor = excluded.visitor`,
          hit.view,
          click.kind,
          click.target,
          hit.visitor,
          hit.at,
          verdict,
          click.count,
        );
      // A visitor found out, either way, takes their earlier visits along.
      if (known && known.verdict !== verdict)
        for (const table of ["views", "watches", "clicks"])
          written += this.write(
            `UPDATE ${table} SET verdict = ? WHERE visitor = ? AND verdict <> ?`,
            verdict,
            hit.visitor,
            verdict,
          );
      this.write(
        `INSERT INTO budget (day, written) VALUES (?, ?)
         ON CONFLICT (day) DO UPDATE SET written = written + excluded.written`,
        day,
        written + 1,
      );
    });
    return "kept";
  }

  dashboard(query: SiteQuery, now = Date.now()): SiteDashboard {
    const key = JSON.stringify(query);
    const cached = this.cache.get(key);
    if (cached && now - cached.at < CACHE_MS) return cached.data as SiteDashboard;
    const data = this.readDashboard(query, now);
    if (this.cache.size > 50) this.cache.clear();
    this.cache.set(key, { at: now, data });
    return data;
  }

  private readDashboard(query: SiteQuery, now: number): SiteDashboard {
    const since = periodStart(now, query.days, query.offset);
    const shown = trafficVerdicts[query.traffic];
    const among = `verdict IN (${marks(shown.length)})`;
    /** Rows of a table in the period, of the traffic shown. */
    const inView = (sql: string, ...bindings: unknown[]) => this.rows(sql, since, ...shown, ...bindings);

    const totals = { visitors: zeroCounts(), views: zeroCounts() };
    for (const row of this.rows(
      "SELECT verdict, count(DISTINCT visitor) AS visitors, count(*) AS views FROM views WHERE at >= ? GROUP BY verdict",
      since,
    )) {
      totals.visitors[asVerdict(row.verdict)] += num(row.visitors);
      totals.views[asVerdict(row.verdict)] += num(row.views);
    }

    const size = bucketSize(query.days);
    const shift = query.offset * 60_000;
    const series = bucketStarts(since, now, query.days, query.offset).map((at) => ({
      at,
      visitors: zeroCounts(),
      views: zeroCounts(),
    }));
    const firstBucket = Math.floor((since + shift) / size);
    for (const row of this.rows(
      `SELECT (at + ?) / ${size} AS bucket, verdict, count(DISTINCT visitor) AS visitors, count(*) AS views
       FROM views WHERE at >= ? GROUP BY bucket, verdict`,
      shift,
      since,
    )) {
      const bucket = series[Math.floor(num(row.bucket)) - firstBucket];
      if (!bucket) continue;
      bucket.visitors[asVerdict(row.verdict)] += num(row.visitors);
      bucket.views[asVerdict(row.verdict)] += num(row.views);
    }

    const pages = inView(
      `SELECT path, count(*) AS views, count(DISTINCT visitor) AS visitors, avg(seen) AS seen
       FROM views WHERE at >= ? AND ${among} GROUP BY path ORDER BY views DESC, path LIMIT ${TOP}`,
    ).map((row) => ({
      path: String(row.path),
      views: num(row.views),
      visitors: num(row.visitors),
      seen: Math.round(num(row.seen)),
    }));

    // Posts are the pages that measure how far through them a reader got.
    const read = inView(
      `SELECT coalesce(sum(${READ}), 0) AS reads, count(DISTINCT CASE WHEN ${READ} THEN visitor END) AS readers,
         coalesce(sum(active), 0) AS active
       FROM views WHERE at >= ? AND ${among} AND progress IS NOT NULL`,
    )[0];
    const posts = inView(
      `SELECT path, count(*) AS views, coalesce(sum(${READ}), 0) AS reads,
         count(DISTINCT CASE WHEN ${READ} THEN visitor END) AS readers, avg(active) AS active, avg(progress) AS progress
       FROM views WHERE at >= ? AND ${among} AND progress IS NOT NULL
       GROUP BY path ORDER BY reads DESC, views DESC, path LIMIT ${TOP}`,
    ).map((row) => ({
      path: String(row.path),
      views: num(row.views),
      reads: num(row.reads),
      readers: num(row.readers),
      active: Math.round(num(row.active)),
      progress: Math.round(num(row.progress)),
    }));

    const watched = inView(
      `SELECT count(*) AS plays, count(DISTINCT visitor) AS viewers, coalesce(sum(played), 0) AS played
       FROM watches WHERE at >= ? AND ${among} AND kind <> 'track'`,
    )[0];
    const videos = inView(
      `SELECT video, max(kind) AS kind, count(*) AS plays, count(DISTINCT visitor) AS viewers, sum(played) AS played,
         avg(CASE WHEN duration > 0 THEN min(covered / duration, 1.0) END) AS completion
       FROM watches WHERE at >= ? AND ${among} AND kind <> 'track'
       GROUP BY video ORDER BY viewers DESC, played DESC LIMIT ${TOP}`,
    ).map((row) => ({
      video: String(row.video),
      kind: (str(row.kind) ?? "video") as SiteDashboard["videos"][number]["kind"],
      plays: num(row.plays),
      viewers: num(row.viewers),
      played: Math.round(num(row.played)),
      completion: share(row.completion),
    }));

    // The music keeps playing from page to page, so a listen is spread over the views it spanned: each listener's are
    // taken together. What they heard of it is the most any of those views saw, since the player's count runs on.
    const listened = inView(
      `SELECT count(DISTINCT visitor) AS listeners, coalesce(sum(played), 0) AS played
       FROM watches WHERE at >= ? AND ${among} AND kind = 'track'`,
    )[0];
    const tracks = inView(
      `SELECT video AS track, count(*) AS listeners, sum(played) AS played,
         avg(CASE WHEN duration > 0 THEN min(covered / duration, 1.0) END) AS completion
       FROM (SELECT video, visitor, sum(played) AS played, max(covered) AS covered, max(duration) AS duration
             FROM watches WHERE at >= ? AND ${among} AND kind = 'track' GROUP BY video, visitor)
       GROUP BY video ORDER BY played DESC, listeners DESC, video LIMIT ${TOP}`,
    ).map((row) => ({
      track: String(row.track),
      listeners: num(row.listeners),
      played: Math.round(num(row.played)),
      completion: share(row.completion),
    }));

    const clicked = inView(
      `SELECT coalesce(sum(count), 0) AS clicks, count(DISTINCT visitor) AS visitors
       FROM clicks WHERE at >= ? AND ${among} AND kind = 'project'`,
    )[0];
    const topClicks = (kind: ClickKind) =>
      inView(
        `SELECT target, sum(count) AS clicks, count(DISTINCT visitor) AS visitors
         FROM clicks WHERE at >= ? AND ${among} AND kind = ?
         GROUP BY target ORDER BY clicks DESC, target LIMIT ${TOP}`,
        kind,
      ).map((row) => ({ target: String(row.target), clicks: num(row.clicks), visitors: num(row.visitors) }));

    const sources = inView(
      `SELECT source AS value, count(DISTINCT visitor) AS visitors FROM views
       WHERE at >= ? AND ${among} AND source IS NOT NULL GROUP BY source ORDER BY visitors DESC, source LIMIT 10`,
    ).map((row) => ({ value: String(row.value), visitors: num(row.visitors) }));

    const countries = inView(
      `SELECT coalesce(country, '') AS value, count(*) AS visitors FROM visitors
       WHERE last_at >= ? AND ${among} GROUP BY value ORDER BY visitors DESC, value LIMIT 10`,
    ).map((row) => ({ value: String(row.value), visitors: num(row.visitors) }));

    const { visitors, next } = this.visitorPage(query, since, shown);
    return {
      since,
      until: now,
      totals,
      reading: { reads: num(read?.reads), readers: num(read?.readers), active: num(read?.active) },
      watching: {
        plays: num(watched?.plays),
        viewers: num(watched?.viewers),
        played: Math.round(num(watched?.played)),
      },
      listening: { listeners: num(listened?.listeners), played: Math.round(num(listened?.played)) },
      clicking: { clicks: num(clicked?.clicks), visitors: num(clicked?.visitors) },
      series,
      pages,
      posts,
      videos,
      tracks,
      projects: topClicks("project").map(({ target, ...counts }) => ({ project: target, ...counts })),
      outbound: topClicks("outbound"),
      sources,
      countries,
      visitors,
      next,
      budget: {
        written: num(this.rows("SELECT written FROM budget WHERE day = ?", utcDay(now))[0]?.written),
        limit: DAILY_WRITES,
      },
    };
  }

  /** Who visited in the period, latest first, narrowed by what they opened, read, watched, heard or clicked. */
  private visitorPage(query: SiteQuery, since: number, shown: Verdict[]) {
    const where = ["last_at >= ?", `verdict IN (${marks(shown.length)})`];
    const bindings: unknown[] = [since, ...shown];
    const filter = filterClause(query.filter, since);
    if (filter) {
      where.push(filter.clause);
      bindings.push(...filter.bindings);
    }
    if (query.before) {
      const [at, id] = query.before.split(":");
      where.push("(last_at < ? OR (last_at = ? AND id < ?))");
      bindings.push(Number(at), Number(at), id);
    }
    const rows = this.rows(
      `SELECT * FROM visitors WHERE ${where.join(" AND ")} ORDER BY last_at DESC, id DESC LIMIT ${LIST_SIZE + 1}`,
      ...bindings,
    );
    const page = rows.slice(0, LIST_SIZE);
    const ids = page.map((row) => String(row.id));
    const listed = `visitor IN (${marks(ids.length)}) AND at >= ?`;
    /** One row per visitor on the page, from a query over their rows in the period (`listed`). */
    const byVisitor = (sql: string) => {
      const found = new Map<string, Row>();
      if (ids.length) for (const row of this.rows(sql, ...ids, since)) found.set(String(row.visitor), row);
      return found;
    };
    const visits = byVisitor(
      `SELECT visitor, count(*) AS views, count(DISTINCT path) AS pages, coalesce(sum(${READ}), 0) AS reads,
         (SELECT path FROM views latest WHERE latest.visitor = views.visitor ORDER BY at DESC LIMIT 1) AS last_path
       FROM views WHERE ${listed} GROUP BY visitor`,
    );
    const watching = byVisitor(
      `SELECT visitor, count(DISTINCT CASE WHEN kind <> 'track' THEN video END) AS videos,
         sum(CASE WHEN kind <> 'track' THEN played ELSE 0 END) AS played,
         sum(CASE WHEN kind = 'track' THEN played ELSE 0 END) AS listened
       FROM watches WHERE ${listed} GROUP BY visitor`,
    );
    const clicking = byVisitor(
      `SELECT visitor, sum(count) FILTER (WHERE kind = 'project') AS clicks,
         sum(count) FILTER (WHERE kind = 'outbound') AS outbound
       FROM clicks WHERE ${listed} GROUP BY visitor`,
    );
    const visitors = page.map((row) => {
      const id = String(row.id);
      const visit = visits.get(id);
      const watch = watching.get(id);
      return visitorOf(row, {
        views: num(visit?.views),
        pages: num(visit?.pages),
        reads: num(visit?.reads),
        videos: num(watch?.videos),
        played: Math.round(num(watch?.played)),
        listened: Math.round(num(watch?.listened)),
        clicks: num(clicking.get(id)?.clicks),
        outboundClicks: num(clicking.get(id)?.outbound),
        lastPath: str(visit?.last_path),
      });
    });
    const end = rows.length > LIST_SIZE ? page.at(-1) : undefined;
    return { visitors, next: end ? `${num(end.last_at)}:${String(end.id)}` : null };
  }

  /** One visitor's every page, video, track and click, latest first. */
  visitor(id: string): VisitorDetail | null {
    const row = this.rows("SELECT * FROM visitors WHERE id = ?", id)[0];
    if (!row) return null;
    const views = this.rows(
      `SELECT id, at, path, source, medium, content, seen, depth, active, progress, coalesce(${READ}, 0) AS read
       FROM views WHERE visitor = ? ORDER BY at DESC LIMIT 300`,
      id,
    ).map((view) => ({
      id: String(view.id),
      at: num(view.at),
      path: String(view.path),
      source: str(view.source),
      medium: str(view.medium),
      content: str(view.content),
      seen: num(view.seen),
      depth: num(view.depth),
      active: num(view.active),
      progress: share(view.progress),
      read: Boolean(num(view.read)),
    }));
    const watches = this.rows(
      `SELECT view, video, kind, at, played, covered, duration FROM watches
       WHERE visitor = ? ORDER BY at DESC LIMIT 300`,
      id,
    ).map((watch) => ({
      view: String(watch.view),
      video: String(watch.video),
      kind: (str(watch.kind) ?? "video") as VisitorDetail["watches"][number]["kind"],
      at: num(watch.at),
      played: num(watch.played),
      covered: num(watch.covered),
      duration: share(watch.duration),
    }));
    const clicks = this.rows(
      "SELECT view, kind, target, at, count FROM clicks WHERE visitor = ? ORDER BY at DESC LIMIT 300",
      id,
    ).map((click) => ({
      view: String(click.view),
      kind: (str(click.kind) ?? "project") as VisitorDetail["clicks"][number]["kind"],
      target: String(click.target),
      at: num(click.at),
      count: num(click.count),
    }));
    const videos = watches.filter((watch) => watch.kind !== "track");
    const tracks = watches.filter((watch) => watch.kind === "track");
    const seconds = (list: typeof watches) => Math.round(list.reduce((sum, watch) => sum + watch.played, 0));
    return {
      visitor: visitorOf(row, {
        views: views.length,
        pages: new Set(views.map((view) => view.path)).size,
        reads: views.filter((view) => view.read).length,
        videos: new Set(videos.map((watch) => watch.video)).size,
        played: seconds(videos),
        listened: seconds(tracks),
        clicks: clicks.filter((click) => click.kind === "project").reduce((sum, click) => sum + click.count, 0),
        outboundClicks: clicks
          .filter((click) => click.kind === "outbound")
          .reduce((sum, click) => sum + click.count, 0),
        lastPath: views[0]?.path ?? null,
      }),
      views,
      watches,
      clicks,
    };
  }
}

function filterClause(filter: Filter | null, since: number): { clause: string; bindings: unknown[] } | null {
  if (!filter) return null;
  const within = (sql: string) => ({ clause: `id IN (${sql})`, bindings: [since, filter.value] });
  switch (filter.kind) {
    case "country":
      return { clause: "coalesce(country, '') = ?", bindings: [filter.value === "unknown" ? "" : filter.value] };
    case "page":
      return within("SELECT visitor FROM views WHERE at >= ? AND path = ?");
    case "read":
      return within(`SELECT visitor FROM views WHERE at >= ? AND path = ? AND ${READ}`);
    case "source":
      return within("SELECT visitor FROM views WHERE at >= ? AND source = ?");
    case "video":
      return within("SELECT visitor FROM watches WHERE at >= ? AND video = ? AND kind <> 'track'");
    case "track":
      return within("SELECT visitor FROM watches WHERE at >= ? AND video = ? AND kind = 'track'");
    case "project":
    case "outbound":
      return {
        clause: "id IN (SELECT visitor FROM clicks WHERE at >= ? AND target = ? AND kind = ?)",
        bindings: [since, filter.value, filter.kind],
      };
  }
}

type Activity = Pick<
  SiteVisitor,
  "views" | "pages" | "reads" | "videos" | "played" | "listened" | "clicks" | "outboundClicks" | "lastPath"
>;
function visitorOf(row: Row, activity: Activity): SiteVisitor {
  return {
    id: String(row.id),
    firstAt: num(row.first_at),
    lastAt: num(row.last_at),
    country: str(row.country),
    region: str(row.region),
    city: str(row.city),
    network: str(row.network),
    browser: str(row.browser),
    os: str(row.os),
    device: str(row.device),
    language: str(row.language),
    timezone: str(row.timezone),
    screen: str(row.screen),
    source: str(row.source),
    bluesky: str(row.bluesky),
    verdict: asVerdict(row.verdict),
    reason: str(row.reason),
    ...activity,
  };
}

/** The name the one stats object goes by. */
const OBJECT = "site";
export const statsObject = (namespace: StatsNamespace) => namespace.get(namespace.idFromName(OBJECT));

/** The cookie that marks the owner's browsers, whose own visits aren't counted. */
export const OWNER_COOKIE = "site-owner";
const ownBrowser = (request: Request) =>
  (request.headers.get("Cookie") ?? "").split(/;\s*/).some((pair) => pair === `${OWNER_COOKIE}=1`);

/**
 * The page Worker's half of a beacon: only the site's own pages may send one, the owner's are dropped, and the answer
 * goes back before the object has kept it, so a page never waits on its stats.
 */
export async function statsBeacon(
  request: Request,
  env: Cloudflare.Env,
  waitUntil: (work: Promise<unknown>) => void,
): Promise<Response> {
  const done = new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  const origin = request.headers.get("Origin");
  const site = request.headers.get("Sec-Fetch-Site");
  if ((origin && origin !== new URL(request.url).origin) || (site && site !== "same-origin"))
    return new Response("Forbidden", { status: 403 });
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BEACON)
    return new Response("Too large", { status: 413 });
  if (ownBrowser(request)) return done;
  const namespace = env.SITE_STATS;
  if (!namespace) return done;
  let beacon;
  try {
    const body = await request.text();
    if (body.length > MAX_BEACON) return new Response("Too large", { status: 413 });
    beacon = readBeacon(JSON.parse(body), new URL(request.url).hostname);
  } catch {
    beacon = null;
  }
  if (!beacon) return new Response("Bad beacon", { status: 400 });
  const hit = await hitFrom(request, beacon);
  waitUntil(
    statsObject(namespace)
      .fetch(new Request("https://stats/hit", { method: "POST", body: JSON.stringify(hit) }))
      .catch((error) => console.error("Keeping a page view failed", error)),
  );
  return done;
}
