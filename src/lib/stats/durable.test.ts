import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import type { SiteQuery } from "./dashboard";
import { DAILY_WRITES, OWNER_COOKIE, SCHEMA_VERSION, SiteStats, type StatsState, statsBeacon } from "./durable";
import type { Hit } from "./hit";

/** The runtime's SQL storage over a real SQLite, so the object's queries run as written. */
function storage(db = new Database(":memory:")): StatsState {
  return {
    storage: {
      sql: {
        exec(query: string, ...bindings: unknown[]) {
          const statement = db.query(query);
          const values = bindings as never[];
          if (statement.columnNames.length) {
            const rows = statement.all(...values) as Record<string, string | number | null>[];
            return { toArray: () => rows, rowsWritten: 0 };
          }
          const { changes } = statement.run(...values);
          return { toArray: () => [], rowsWritten: changes };
        },
      },
      transactionSync: <T>(work: () => T) => db.transaction(work)(),
    },
  };
}

const NOW = Date.UTC(2026, 10, 30, 12);
let address = 0;
function hit(fields: Partial<Hit> = {}): Hit {
  return {
    at: NOW - 60_000,
    view: "view-0001-aaaa",
    visitor: "visitor-0001-aaaa",
    path: "/",
    source: null,
    medium: null,
    content: null,
    screen: "390x844",
    timezone: "Europe/Berlin",
    language: "de-DE",
    bluesky: null,
    seen: 0,
    depth: 0,
    active: 0,
    progress: null,
    words: null,
    interacted: false,
    watches: [],
    clicks: [],
    country: "DE",
    region: "Berlin",
    city: "Berlin",
    network: "Deutsche Telekom AG",
    browser: "Safari",
    os: "iOS",
    device: "phone",
    bot: null,
    cloud: false,
    address: `network-${address++}`,
    ...fields,
  };
}
const query = (fields: Partial<SiteQuery> = {}): SiteQuery => ({
  days: 7,
  traffic: "people",
  filter: null,
  offset: 0,
  before: null,
  ...fields,
});

test("a visitor who touches the page becomes a person, and takes their earlier pages along", () => {
  const stats = new SiteStats(storage());
  expect(stats.record(hit({ source: "x.com" }))).toBe("kept");
  expect(stats.dashboard(query({ traffic: "all" }), NOW).totals.visitors).toEqual({ person: 0, unsure: 1, bot: 0 });

  // the next page is watched and scrolled; leaving it sends what happened
  stats.record(hit({ view: "view-0002-aaaa", path: "/videos/3kabc", at: NOW - 30_000 }));
  stats.record(
    hit({
      view: "view-0002-aaaa",
      path: "/videos/3kabc",
      at: NOW - 1_000,
      seen: 25_000,
      depth: 80,
      interacted: true,
      watches: [{ video: "3kabc", kind: "video", played: 20, covered: 20, duration: 40 }],
    }),
  );
  const board = stats.dashboard(query(), NOW);
  expect(board.totals.visitors).toEqual({ person: 1, unsure: 0, bot: 0 });
  expect(board.totals.views).toEqual({ person: 2, unsure: 0, bot: 0 });
  expect(board.pages).toEqual([
    { path: "/", views: 1, visitors: 1, seen: 0 },
    { path: "/videos/3kabc", views: 1, visitors: 1, seen: 25_000 },
  ]);
  expect(board.videos).toEqual([{ video: "3kabc", kind: "video", plays: 1, viewers: 1, played: 20, completion: 0.5 }]);
  expect(board.watching).toEqual({ plays: 1, viewers: 1, played: 20 });
  expect(board.sources).toEqual([{ value: "x.com", visitors: 1 }]);
  expect(board.countries).toEqual([{ value: "DE", visitors: 1 }]);
  expect(board.visitors).toHaveLength(1);
  expect(board.visitors[0]).toMatchObject({
    id: "visitor-0001-aaaa",
    verdict: "person",
    source: "x.com",
    views: 2,
    pages: 2,
    videos: 1,
    played: 20,
    lastPath: "/videos/3kabc",
  });
  expect(board.series).toHaveLength(7);
  expect(board.series.at(-1)).toEqual({
    at: Date.UTC(2026, 10, 30),
    visitors: { person: 1, unsure: 0, bot: 0 },
    views: { person: 2, unsure: 0, bot: 0 },
  });
  // a day is drawn by the hour, on the viewer's clock
  const today = stats.dashboard(query({ days: 1, offset: 60 }), NOW);
  expect(today.series).toHaveLength(14);
  expect(today.series.at(-1)).toMatchObject({ at: Date.UTC(2026, 10, 30, 12), visitors: { person: 0 } });
  expect(today.series.at(-2)).toMatchObject({ at: Date.UTC(2026, 10, 30, 11), visitors: { person: 1 } });
});

test("a leave sent twice keeps the larger of each measure", () => {
  const stats = new SiteStats(storage());
  const watch = { video: "3kabc", kind: "short" as const, played: 12, covered: 10, duration: 20 };
  stats.record(hit({ seen: 9_000, interacted: true, watches: [watch] }));
  stats.record(hit({ seen: 4_000, watches: [{ ...watch, played: 5, covered: 5 }] }));
  const detail = stats.visitor("visitor-0001-aaaa");
  if (!detail) throw new Error("Expected a recorded visitor");
  expect(detail.views).toHaveLength(1);
  expect(detail.views[0].seen).toBe(9_000);
  expect(detail.watches).toEqual([
    { view: "view-0001-aaaa", video: "3kabc", kind: "short", at: NOW - 60_000, played: 12, covered: 10, duration: 20 },
  ]);
  expect(detail.visitor).toMatchObject({ verdict: "person", views: 1, pages: 1, videos: 1, played: 12 });
});

test("bots are counted apart and left out of the people's view", () => {
  const stats = new SiteStats(storage());
  stats.record(hit({ interacted: true }));
  stats.record(
    hit({ view: "view-bot1-aaaa", visitor: "visitor-bot1-aaaa", bot: "Google", interacted: true, path: "/posts/x" }),
  );
  stats.record(hit({ view: "view-bot2-aaaa", visitor: "visitor-bot2-aaaa", cloud: true, path: "/posts/x" }));
  const people = stats.dashboard(query(), NOW);
  expect(people.totals.visitors).toEqual({ person: 1, unsure: 0, bot: 2 });
  expect(people.pages.map((page) => page.path)).toEqual(["/"]);
  expect(people.visitors.map((visitor) => visitor.id)).toEqual(["visitor-0001-aaaa"]);
  const bots = stats.dashboard(query({ traffic: "bots" }), NOW);
  expect(bots.pages).toEqual([{ path: "/posts/x", views: 2, visitors: 2, seen: 0 }]);
  expect(bots.visitors.map((visitor) => [visitor.id, visitor.reason]).sort()).toEqual([
    ["visitor-bot1-aaaa", "Google"],
    ["visitor-bot2-aaaa", "Cloud network, never interacted"],
  ]);
});

test("the visitors list narrows to a page, a video, a source or a country, and pages through", () => {
  const stats = new SiteStats(storage());
  for (let n = 0; n < 45; n++)
    stats.record(
      hit({
        view: `view-${String(n).padStart(4, "0")}-list`,
        visitor: `visitor-${String(n).padStart(4, "0")}-list`,
        at: NOW - 100_000 + n,
        interacted: true,
        path: n % 2 ? "/videos" : "/",
        country: n === 3 ? "JP" : "DE",
        source: n === 4 ? "bsky.app" : null,
        watches: n === 5 ? [{ video: "3kabc", kind: "video", played: 3, covered: 3, duration: 9 }] : [],
      }),
    );
  const first = stats.dashboard(query(), NOW);
  expect(first.visitors).toHaveLength(40);
  expect(first.visitors[0].id).toBe("visitor-0044-list");
  const rest = stats.dashboard(query({ before: first.next }), NOW);
  expect(rest.visitors.map((visitor) => visitor.id)).toEqual([
    "visitor-0004-list",
    "visitor-0003-list",
    "visitor-0002-list",
    "visitor-0001-list",
    "visitor-0000-list",
  ]);
  expect(rest.next).toBeNull();
  const ids = (filter: SiteQuery["filter"]) => stats.dashboard(query({ filter }), NOW).visitors.map((v) => v.id);
  expect(ids({ kind: "page", value: "/videos" })).toHaveLength(22);
  expect(ids({ kind: "video", value: "3kabc" })).toEqual(["visitor-0005-list"]);
  expect(ids({ kind: "source", value: "bsky.app" })).toEqual(["visitor-0004-list"]);
  expect(ids({ kind: "country", value: "JP" })).toEqual(["visitor-0003-list"]);
});

test("a post counts as read when the reader got to its end after long enough to have read it", () => {
  const stats = new SiteStats(storage());
  const post = (n: number, fields: Partial<Hit>) =>
    stats.record(
      hit({
        view: `view-${n}-read`,
        visitor: `visitor-${n}-read`,
        interacted: true,
        path: "/posts/fair-play",
        ...fields,
      }),
    );
  post(1, { progress: 96, active: 95_000, words: 1200 }); // read
  post(2, { progress: 100, active: 6_000, words: 1200 }); // skimmed to the end
  post(3, { progress: 40, active: 120_000, words: 1200 }); // stopped halfway
  // a 100-word post takes 25 seconds to read, so a quarter of that is enough
  post(4, { path: "/posts/short", progress: 100, active: 7_000, words: 100 });
  post(5, { path: "/music", active: 50_000 }); // not a post
  const board = stats.dashboard(query(), NOW);
  expect(board.reading).toEqual({ reads: 2, readers: 2, active: 228_000 });
  expect(board.posts).toEqual([
    { path: "/posts/fair-play", views: 3, reads: 1, readers: 1, active: 73_667, progress: 79 },
    { path: "/posts/short", views: 1, reads: 1, readers: 1, active: 7_000, progress: 100 },
  ]);
  const ids = (filter: SiteQuery["filter"]) => stats.dashboard(query({ filter }), NOW).visitors.map((v) => v.id);
  expect(ids({ kind: "read", value: "/posts/fair-play" })).toEqual(["visitor-1-read"]);
  expect(ids({ kind: "page", value: "/posts/fair-play" }).sort()).toEqual([
    "visitor-1-read",
    "visitor-2-read",
    "visitor-3-read",
  ]);
  expect(stats.visitor("visitor-1-read")?.views[0]).toMatchObject({ active: 95_000, progress: 96, read: true });
  expect(stats.visitor("visitor-1-read")?.visitor.reads).toBe(1);
  expect(stats.visitor("visitor-5-read")?.views[0]).toMatchObject({ progress: null, read: false });
});

test("a track heard across pages is one listen, and its share is the most any page heard", () => {
  const stats = new SiteStats(storage());
  const track = (view: string, visitor: string, played: number, covered: number) =>
    stats.record(
      hit({
        view,
        visitor,
        interacted: true,
        watches: [{ video: "dreaming", kind: "track", played, covered, duration: 100 }],
      }),
    );
  // the player keeps going from one page to the next
  track("view-1-music", "visitor-1-music", 30, 30);
  track("view-2-music", "visitor-1-music", 40, 70);
  track("view-3-music", "visitor-2-music", 100, 100);
  stats.record(
    hit({
      view: "view-4-music",
      visitor: "visitor-3-music",
      interacted: true,
      watches: [{ video: "3kabc", kind: "video", played: 12, covered: 12, duration: 24 }],
    }),
  );
  const board = stats.dashboard(query(), NOW);
  expect(board.listening).toEqual({ listeners: 2, played: 170 });
  expect(board.tracks).toEqual([{ track: "dreaming", listeners: 2, played: 170, completion: 0.85 }]);
  // music isn't video
  expect(board.watching).toEqual({ plays: 1, viewers: 1, played: 12 });
  expect(board.videos.map((video) => video.video)).toEqual(["3kabc"]);
  const ids = (filter: SiteQuery["filter"]) => stats.dashboard(query({ filter }), NOW).visitors.map((v) => v.id);
  expect(ids({ kind: "track", value: "dreaming" }).sort()).toEqual(["visitor-1-music", "visitor-2-music"]);
  expect(ids({ kind: "video", value: "dreaming" })).toEqual([]);
  expect(board.visitors.find((v) => v.id === "visitor-1-music")).toMatchObject({ listened: 70, played: 0, videos: 0 });
  expect(stats.visitor("visitor-1-music")?.visitor).toMatchObject({ listened: 70, videos: 0 });
});

test("clicks on projects are counted once per view, by project and by who clicked", () => {
  const stats = new SiteStats(storage());
  const click = (view: string, visitor: string, target: string, count: number) =>
    stats.record(
      hit({ view, visitor, interacted: true, path: "/projects", clicks: [{ kind: "project", target, count }] }),
    );
  click("view-1-click", "visitor-1-click", "fuji", 1);
  // the same view sent again with a second click on it
  click("view-1-click", "visitor-1-click", "fuji", 2);
  click("view-2-click", "visitor-2-click", "fuji", 1);
  click("view-3-click", "visitor-2-click", "cage", 1);
  const board = stats.dashboard(query(), NOW);
  expect(board.clicking).toEqual({ clicks: 4, visitors: 2 });
  expect(board.projects).toEqual([
    { project: "fuji", clicks: 3, visitors: 2 },
    { project: "cage", clicks: 1, visitors: 1 },
  ]);
  const ids = (filter: SiteQuery["filter"]) => stats.dashboard(query({ filter }), NOW).visitors.map((v) => v.id);
  expect(ids({ kind: "project", value: "cage" })).toEqual(["visitor-2-click"]);
  expect(board.visitors.find((v) => v.id === "visitor-1-click")?.clicks).toBe(2);
  expect(
    stats
      .visitor("visitor-2-click")
      ?.clicks.map((c) => [c.target, c.count])
      .sort(),
  ).toEqual([
    ["cage", 1],
    ["fuji", 1],
  ]);
  // a bot's clicks move with its verdict
  stats.record(hit({ view: "view-4-click", visitor: "visitor-1-click", bot: "Script" }));
  expect(stats.dashboard(query({ traffic: "bots" }), NOW + 61_000).projects).toEqual([
    { project: "fuji", clicks: 2, visitors: 1 },
  ]);
});

test("outbound links count clicks and distinct visitors separately from project clicks", () => {
  const stats = new SiteStats(storage());
  const target = "https://github.com/kualta/site";
  const first = hit({
    interacted: true,
    path: "/projects",
    clicks: [
      { kind: "project", target: "site", count: 2 },
      { kind: "outbound", target, count: 2 },
    ],
  });
  stats.record(first);
  stats.record(first);
  const clicks: Hit["clicks"] = [{ kind: "outbound", target, count: 1 }];
  stats.record(hit({ view: "another-view", visitor: "another-person", interacted: true, clicks }));
  stats.record(hit({ view: "other-view", visitor: "other-person", interacted: true }));
  stats.record(hit({ view: "bot-view", visitor: "bot-visitor", bot: "Script", clicks }));
  const board = stats.dashboard(query({ filter: { kind: "outbound", value: target } }), NOW);
  expect(board.outbound).toEqual([{ target, clicks: 3, visitors: 2 }]);
  expect(board.clicking).toEqual({ clicks: 2, visitors: 1 });
  expect(board.visitors).toHaveLength(2);
  expect(board.visitors.find((v) => v.id === "another-person")).toMatchObject({ clicks: 0, outboundClicks: 1 });
  const detail = stats.visitor(first.visitor);
  expect(detail?.visitor).toMatchObject({ clicks: 2, outboundClicks: 2 });
  expect(detail?.clicks).toContainEqual({ view: first.view, at: first.at, kind: "outbound", target, count: 2 });
});

test("a database from the first version is brought up to this one and keeps what it had", () => {
  const db = new Database(":memory:");
  // the first version's tables, as production has them, with a view in them
  db.run(`CREATE TABLE visitors (id TEXT PRIMARY KEY, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL,
    country TEXT, region TEXT, city TEXT, network TEXT, browser TEXT, os TEXT, device TEXT, language TEXT,
    timezone TEXT, screen TEXT, source TEXT, bluesky TEXT, bot TEXT, cloud INTEGER NOT NULL DEFAULT 0,
    interacted INTEGER NOT NULL DEFAULT 0, verdict TEXT NOT NULL, reason TEXT) WITHOUT ROWID`);
  db.run(`CREATE TABLE views (id TEXT PRIMARY KEY, visitor TEXT NOT NULL, at INTEGER NOT NULL, path TEXT NOT NULL,
    source TEXT, verdict TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, depth INTEGER NOT NULL DEFAULT 0,
    interacted INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID`);
  db.run("INSERT INTO visitors (id, first_at, last_at, verdict) VALUES ('visitor-old-0001', ?, ?, 'person')", [
    NOW - 1000,
    NOW - 1000,
  ]);
  db.run(
    "INSERT INTO views (id, visitor, at, path, verdict, seen) VALUES ('view-old-0001', 'visitor-old-0001', ?, '/', 'person', 4000)",
    [NOW - 1000],
  );
  const stats = new SiteStats(storage(db));
  expect(db.query("SELECT value FROM meta WHERE key = 'schema'").get()).toEqual({ value: SCHEMA_VERSION });
  expect(stats.visitor("visitor-old-0001")?.views).toEqual([
    {
      id: "view-old-0001",
      at: NOW - 1000,
      path: "/",
      source: null,
      medium: null,
      content: null,
      seen: 4000,
      depth: 0,
      active: 0,
      progress: null,
      read: false,
    },
  ]);
  stats.record(hit({ interacted: true, clicks: [{ kind: "project", target: "fuji", count: 1 }] }));
  expect(stats.dashboard(query(), NOW).clicking.clicks).toBe(1);
  // and a second start leaves it be
  new SiteStats(storage(db));
  expect(db.query("SELECT count(*) AS n FROM views").get()).toEqual({ n: 2 });
});

test("stops writing for the day at its budget, and caps one network", () => {
  const state = storage();
  const stats = new SiteStats(state);
  state.storage.sql.exec("INSERT INTO budget (day, written) VALUES (?, ?)", "2026-11-30", DAILY_WRITES);
  expect(stats.record(hit())).toBe("full");
  expect(stats.record(hit({ at: NOW + 86_400_000 }))).toBe("kept");

  const busy = new SiteStats(storage());
  const results = Array.from({ length: 250 }, (_, n) =>
    busy.record(hit({ view: `view-${n}-busy-net`, address: "one" })),
  );
  expect(results.filter((result) => result === "limited")).toHaveLength(10);
});

test("the beacon takes only the site's own pages, skips the owner's and answers before keeping it", async () => {
  const sent: Request[] = [];
  const work: Promise<unknown>[] = [];
  const env = {
    SITE_STATS: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: async (request: Request) => {
          sent.push(request);
          return Response.json({ recorded: "kept" });
        },
      }),
    },
  } as unknown as Cloudflare.Env;
  const body = JSON.stringify({ view: "view-0001-aaaa", visitor: "visitor-0001-aaaa", path: "/", interacted: true });
  const beacon = (headers: Record<string, string> = {}) =>
    statsBeacon(
      new Request("https://kualta.dev/api/stats", {
        method: "POST",
        body,
        headers: { Origin: "https://kualta.dev", "User-Agent": "Mozilla/5.0 (Macintosh) Safari", ...headers },
      }),
      env,
      (promise) => work.push(promise),
    );
  expect((await beacon({ Origin: "https://elsewhere.example" })).status).toBe(403);
  expect((await beacon({ Cookie: `theme=dark; ${OWNER_COOKIE}=1` })).status).toBe(204);
  expect(sent).toHaveLength(0);
  expect((await beacon()).status).toBe(204);
  await Promise.all(work);
  expect(sent).toHaveLength(1);
  expect(await sent[0].json()).toMatchObject({ view: "view-0001-aaaa", interacted: true, path: "/" });
});

test("a view keeps the utm_medium and utm_content its landing address carried, through its leave", () => {
  const stats = new SiteStats(storage());
  stats.record(hit({ source: "bsky", medium: "social", content: "post-1" }));
  // leaving sends the view again without the tags, which keeps them
  stats.record(hit({ seen: 8_000 }));
  stats.record(hit({ view: "view-0002-aaaa", at: NOW - 30_000, path: "/feed" }));
  expect(stats.visitor("visitor-0001-aaaa")?.views).toEqual([
    expect.objectContaining({ id: "view-0002-aaaa", source: null, medium: null, content: null }),
    expect.objectContaining({ id: "view-0001-aaaa", source: "bsky", medium: "social", content: "post-1", seen: 8_000 }),
  ]);
});
