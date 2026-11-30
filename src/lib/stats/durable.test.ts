import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import type { SiteQuery } from "./dashboard";
import { DAILY_WRITES, OWNER_COOKIE, SiteStats, type StatsState, statsBeacon } from "./durable";
import type { Hit } from "./hit";

/** The runtime's SQL storage over a real SQLite, so the object's queries run as written. */
function storage(): StatsState {
  const db = new Database(":memory:");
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
    screen: "390x844",
    timezone: "Europe/Berlin",
    language: "de-DE",
    bluesky: null,
    seen: 0,
    depth: 0,
    interacted: false,
    watches: [],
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
  const detail = stats.visitor("visitor-0001-aaaa")!;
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
