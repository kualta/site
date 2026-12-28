import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import {
  analyticsOverview,
  analyticsPage,
  analyticsSeries,
  claimAnalytics,
  parseKinds,
  readThumbnail,
  requestRefresh,
  saveAnalytics,
  storeThumbnail,
} from "./analytics";
import {
  addUp,
  combined,
  cumulativeSeries,
  dailySeries,
  dayTicks,
  groupMarks,
  metricSeries,
  metricValue,
  retentionByPlatform,
  stackExtent,
  stackOrder,
  timeAgo,
  timeTicks,
  validMetrics,
  valueTicks,
  watchTime,
} from "./metrics";
import { platforms } from "./presets";
import type { NewsletterDB } from "../newsletter/types";
function fixture() {
  const sql = new Database(":memory:");
  for (const file of [
    "0002_publisher.sql",
    "0003_publisher_accounts.sql",
    "0005_publisher_deletions.sql",
    "0006_publisher_analytics.sql",
    "0008_publisher_target_finished.sql",
    "0009_publisher_reposts.sql",
    "0010_publisher_thumbnails.sql",
    "0011_publisher_schedule.sql",
    "0012_publisher_content.sql",
    "0015_publisher_content_number.sql",
    "0016_publisher_metric_days.sql",
    "0018_publisher_deletion_hide.sql",
  ])
    sql.exec(readFileSync(`migrations/${file}`, "utf8"));
  const db = {
    prepare(query: string) {
      let values: any[] = [];
      const statement = {
        bind(...args: any[]) {
          values = args;
          return statement;
        },
        async first() {
          return sql.query(query).get(...values);
        },
        async all() {
          return { results: sql.query(query).all(...values) };
        },
        async run() {
          return { meta: sql.query(query).run(...values) };
        },
        sync() {
          return sql.query(query).run(...values);
        },
      };
      return statement;
    },
    async batch(statements: any[]) {
      return sql.transaction(() => statements.map((s) => s.sync()))();
    },
  } as NewsletterDB;
  const job = crypto.randomUUID();
  sql
    .query("INSERT INTO publisher_jobs VALUES (?,?,?)")
    .run(job, JSON.stringify({ title: "Test post", kind: "photo", media: [] }), Date.now());
  function target(platform = "twitter", state = "succeeded") {
    const id = crypto.randomUUID();
    sql
      .query("INSERT INTO publisher_targets(id,job_id,platform,state,url) VALUES(?,?,?,?,?)")
      .run(id, job, platform, state, "https://example.com/post");
    return id;
  }
  return { sql, db, job, target };
}
test("analytics leases each eligible publication once and excludes deleted/pending destinations", async () => {
  const f = fixture();
  const x = f.target(),
    deleted = f.target("grain");
  f.target("bluesky", "queued");
  f.sql.query("INSERT INTO publisher_deletions(target_id,state,requested_at) VALUES(?,'deleted',0)").run(deleted);
  const claim = await claimAnalytics(f.db, ["twitter", "grain", "bluesky"]);
  expect(claim?.target_id).toBe(x);
  expect(await claimAnalytics(f.db, ["twitter", "grain", "bluesky"])).toBeNull();
  await saveAnalytics(f.db, x, claim!.claim, { views: 0, likes: 3 });
  const page = await analyticsPage(f.db, null);
  expect(page.posts[0].targets.find((t: any) => t.id === x)?.metrics).toEqual({ views: 0, likes: 3 });
  expect(await claimAnalytics(f.db, ["twitter"])).toBeNull();
  f.sql.close();
});
test("a due check nothing can read waits an hour, so the helper's next asks don't read it again", async () => {
  const f = fixture();
  const unsigned = f.target("instagram"),
    deleted = f.target("grain");
  f.sql.query("INSERT INTO publisher_deletions(target_id,state,requested_at) VALUES(?,'deleted',0)").run(deleted);
  const before = Date.now();
  expect(await claimAnalytics(f.db, ["twitter", "grain"])).toBeNull();
  const nextAt = (id: string) =>
    (f.sql.query("SELECT next_at FROM publisher_metric_checks WHERE target_id=?").get(id) as { next_at: number })
      .next_at;
  expect(nextAt(unsigned)).toBeGreaterThanOrEqual(before + 60 * 60_000);
  expect(nextAt(deleted)).toBeGreaterThanOrEqual(before + 60 * 60_000);
  const readable = f.target();
  expect((await claimAnalytics(f.db, ["twitter", "grain"]))?.target_id).toBe(readable);
  f.sql.close();
});
test("a destination is read hourly for three days, every six hours to a month, then daily, failed or not", async () => {
  const f = fixture();
  const id = f.target();
  const day = 86_400_000;
  const now = Date.now();
  async function hoursToNextRead(finishedAt: number | null, error?: string) {
    f.sql.query("UPDATE publisher_targets SET finished_at=? WHERE id=?").run(finishedAt, id);
    f.sql.query("UPDATE publisher_metric_checks SET next_at=0").run();
    const { claim } = (await claimAnalytics(f.db, ["twitter"]))!;
    const before = Date.now();
    await saveAnalytics(f.db, id, claim, { views: 1 }, error);
    const { next_at } = f.sql.query("SELECT next_at FROM publisher_metric_checks WHERE target_id=?").get(id) as {
      next_at: number;
    };
    return Math.round((next_at - before) / 3_600_000);
  }
  expect(await hoursToNextRead(now)).toBe(1);
  expect(await hoursToNextRead(now - 3 * day + 60_000)).toBe(1);
  expect(await hoursToNextRead(now - 3 * day - 60_000)).toBe(6);
  expect(await hoursToNextRead(now - 29 * day)).toBe(6);
  expect(await hoursToNextRead(now - 31 * day)).toBe(24);
  expect(await hoursToNextRead(now - 31 * day, "Session expired")).toBe(24);
  // A publication without a finish time counts from its post's creation.
  f.sql.query("UPDATE publisher_jobs SET created_at=?").run(now - 10 * day);
  expect(await hoursToNextRead(null)).toBe(6);
  f.sql.close();
});
test("errors preserve snapshots and stale receipts cannot overwrite a newer lease", async () => {
  const f = fixture();
  const id = f.target();
  const first = (await claimAnalytics(f.db, ["twitter"]))!;
  await saveAnalytics(f.db, id, first.claim, { views: 100 });
  await saveAnalytics(f.db, id, first.claim, { views: 500 });
  f.sql.query("UPDATE publisher_metric_checks SET next_at=0").run();
  const next = (await claimAnalytics(f.db, ["twitter"]))!;
  await saveAnalytics(f.db, id, first.claim, { views: 900 });
  await saveAnalytics(f.db, id, next.claim, null, "Session expired");
  const rows = f.sql.query("SELECT * FROM publisher_metric_snapshots").all();
  expect(rows).toHaveLength(1);
  const target = (await analyticsPage(f.db, null)).posts[0].targets[0];
  expect(target.metrics.views).toBe(100);
  expect(target.analytics_error).toBe("Session expired");
  f.sql.close();
});
test("expired read leases can retry and history returns daily closing samples", async () => {
  const f = fixture();
  const id = f.target();
  const old = (await claimAnalytics(f.db, ["twitter"]))!;
  f.sql.query("UPDATE publisher_metric_checks SET next_at=0").run();
  const next = (await claimAnalytics(f.db, ["twitter"]))!;
  expect(next.claim).not.toBe(old.claim);
  for (const [at, views] of [
    [86400000, 10],
    [86400001, 20],
    [172800000, 30],
  ])
    f.sql.query("INSERT INTO publisher_metric_snapshots VALUES(?,?,?)").run(id, at, JSON.stringify({ views }));
  expect((await analyticsSeries(f.db, f.job)).map((s) => s.metrics.views)).toEqual([20, 30]);
  f.sql.close();
});
test("history keeps hourly closes for the last three days and daily closes before that", async () => {
  const f = fixture();
  const id = f.target();
  const hour = 3_600_000;
  const now = 1000 * 24 * hour;
  const old = now - 10 * 24 * hour;
  for (const [at, views] of [
    [old + hour, 1],
    [old + 2 * hour, 2],
    [now - 5 * hour, 3],
    [now - 5 * hour + 60_000, 4],
    [now - 4 * hour, 5],
  ])
    f.sql.query("INSERT INTO publisher_metric_snapshots VALUES(?,?,?)").run(id, at, JSON.stringify({ views }));
  const series = await analyticsSeries(f.db, f.job, now);
  expect(series.map((s) => s.metrics.views)).toEqual([2, 4, 5]);
  expect(series[0].platform).toBe("twitter");
  f.sql.close();
});
test("a refresh queues only readable destinations not checked in the last five minutes", async () => {
  const f = fixture();
  const due = f.target("bluesky");
  const recent = f.target("twitter");
  const deleted = f.target("grain");
  f.target("tiktok", "queued");
  f.sql.query("UPDATE publisher_metric_checks SET next_at=9e15,checked_at=? WHERE target_id=?").run(Date.now(), recent);
  f.sql.query("UPDATE publisher_metric_checks SET next_at=9e15,checked_at=1 WHERE target_id=?").run(due);
  f.sql.query("INSERT INTO publisher_deletions(target_id,state,requested_at) VALUES(?,'deleted',0)").run(deleted);
  const before = Date.now();
  const { at, queued } = await requestRefresh(f.db, f.job);
  expect(at).toBeGreaterThanOrEqual(before);
  expect(queued).toEqual([due]);
  const row = f.sql.query("SELECT next_at FROM publisher_metric_checks WHERE target_id=?").get(due) as {
    next_at: number;
  };
  expect(row.next_at).toBe(0);
  f.sql.close();
});
test("the overview adds up each destination's closing views by day", async () => {
  const f = fixture();
  const day = 86_400_000;
  const start = 20_000 * day;
  const youtube = f.target("youtube");
  const tiktok = f.target("tiktok");
  const bluesky = f.target("bluesky");
  for (const [id, at, metrics] of [
    [youtube, start + 1_000, { views: 10 }],
    [youtube, start + 2_000, { views: 15 }],
    [tiktok, start + 3_000, { impressions: 7, views: 99 }],
    [bluesky, start + 4_000, { likes: 40 }],
    [youtube, start + day, { views: 12 }],
    [tiktok, start + 3 * day, { impressions: 20 }],
  ] as const)
    f.sql.query("INSERT INTO publisher_metric_snapshots VALUES(?,?,?)").run(id, at, JSON.stringify(metrics));
  const { changes } = await analyticsOverview(f.db, 0);
  expect(cumulativeSeries(changes).map((point) => [point.at, point.value, point.parts])).toEqual([
    [start + 3_000, 22, { youtube: 15, tiktok: 7 }],
    [start + day, 19, { youtube: 12, tiktok: 7 }],
    [start + 2 * day, 19, { youtube: 12, tiktok: 7 }],
    [start + 3 * day, 32, { youtube: 12, tiktok: 20 }],
  ]);
  // Five hours behind UTC, the first readings belong to the day before.
  const local = await analyticsOverview(f.db, -300);
  expect(local.changes.map((row) => row.day)).toEqual([19_999, 19_999, 20_000, 20_002]);
  f.sql.close();
});
test("each reading saved keeps the days of every clock that has asked, and a new clock fills from the snapshots", async () => {
  const f = fixture();
  const id = f.target("youtube");
  f.sql.query("INSERT INTO publisher_metric_snapshots VALUES(?,?,?)").run(id, 1_000, JSON.stringify({ views: 10 }));
  async function read(metrics: unknown, error?: string) {
    f.sql.query("UPDATE publisher_metric_checks SET next_at=0").run();
    const { claim } = (await claimAnalytics(f.db, ["youtube"]))!;
    await saveAnalytics(f.db, id, claim, metrics, error);
  }
  const changes = async (utcOffset: number) =>
    (await analyticsOverview(f.db, utcOffset)).changes.map((row) => row.change);
  expect(await changes(0)).toEqual([10]);
  await read({ views: 25 });
  // Neither a failed read nor one without views has a day to close.
  await read(null, "Session expired");
  await read({ likes: 3 });
  expect(await changes(0)).toEqual([10, 15]);
  expect(await changes(60)).toEqual([10, 15]);
  // A later reading the same day becomes that day's close on both clocks.
  await read({ views: 40 });
  expect(await changes(0)).toEqual([10, 30]);
  expect(await changes(60)).toEqual([10, 30]);
  expect(f.sql.query("SELECT utc_offset, COUNT(*) AS n FROM publisher_metric_days GROUP BY utc_offset").all()).toEqual([
    { utc_offset: 0, n: 2 },
    { utc_offset: 60, n: 2 },
  ]);
  f.sql.close();
});
test("the overview marks videos that are still up, when they went out, with YouTube's thumbnail", async () => {
  const f = fixture();
  const job = (kind: string, title: string) => {
    const id = crypto.randomUUID();
    f.sql
      .query("INSERT INTO publisher_jobs VALUES (?,?,?)")
      .run(id, JSON.stringify({ title, caption: "", kind, media: [] }), 100);
    return id;
  };
  const target = (jobId: string, platform: string, url: string, finished: number | null, state = "succeeded") => {
    const id = crypto.randomUUID();
    f.sql
      .query("INSERT INTO publisher_targets(id,job_id,platform,state,url,finished_at) VALUES(?,?,?,?,?,?)")
      .run(id, jobId, platform, state, url, finished);
    return id;
  };
  const short = job("video", "Short");
  target(short, "tiktok", "https://www.tiktok.com/@_/video/1", 500);
  target(short, "youtube", "https://www.youtube.com/shorts/abcdefghijk", 400);
  target(short, "instagram", "https://www.instagram.com/p/x/", 300, "failed");
  const elsewhere = job("mixed", "Elsewhere");
  target(elsewhere, "xiaohongshu", "https://www.rednote.com/explore/1", null);
  const gone = job("video", "Gone");
  const deleted = target(gone, "youtube", "https://youtu.be/abcdefghijk", 50);
  f.sql.query("INSERT INTO publisher_deletions(target_id,state,requested_at) VALUES(?,'deleted',0)").run(deleted);
  target(job("video", "Never out"), "youtube", "https://youtu.be/abcdefghijk", 60, "failed");
  target(job("photo", "Photo"), "instagram", "https://www.instagram.com/p/y/", 70);
  const { videos } = await analyticsOverview(f.db, 0);
  expect(videos).toEqual([
    { id: elsewhere, at: 100, label: "Elsewhere", thumbnail: null },
    { id: short, at: 400, label: "Short", thumbnail: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg" },
  ]);
  // Without videos asked for, nothing is marked.
  expect((await analyticsOverview(f.db, 0, ["photo"])).videos).toEqual([]);
  expect((await analyticsOverview(f.db, 0, ["mixed"])).videos.map((video) => video.id)).toEqual([elsewhere]);
  f.sql.close();
});
test("the list and the overview count only the kinds of post asked for", async () => {
  const f = fixture();
  const photo = f.target("instagram");
  const text = crypto.randomUUID();
  f.sql
    .query("INSERT INTO publisher_jobs VALUES (?,?,?)")
    .run(text, JSON.stringify({ title: "", caption: "meow", kind: "text", media: [] }), Date.now() + 1);
  const said = crypto.randomUUID();
  f.sql
    .query("INSERT INTO publisher_targets(id,job_id,platform,state,url,finished_at) VALUES(?,?,?,?,?,?)")
    .run(said, text, "twitter", "succeeded", "https://x.com/k/status/1", 10);
  for (const [id, views, watch] of [
    [photo, 40, null],
    [said, 7, 2_000],
  ] as const)
    f.sql
      .query("INSERT INTO publisher_metric_snapshots VALUES(?,?,?)")
      .run(id, 86_400_000, JSON.stringify({ views, ...(watch ? { average_watch_ms: watch } : {}) }));
  const ids = async (kinds?: ("photo" | "text")[]) =>
    (await analyticsPage(f.db, null, kinds)).posts.map((post) => post.id);
  expect(await ids()).toEqual([text, f.job]);
  expect(await ids(["photo"])).toEqual([f.job]);
  expect(await ids(["text"])).toEqual([text]);
  expect((await analyticsOverview(f.db, 0)).changes.map((row) => row.change).sort()).toEqual([40, 7]);
  const photos = await analyticsOverview(f.db, 0, ["photo"]);
  expect(photos.changes.map((row) => [row.platform, row.change])).toEqual([["instagram", 40]]);
  expect(photos.retention).toEqual([]);
  expect((await analyticsOverview(f.db, 0, ["text"])).retention.map((row) => row.platform)).toEqual(["twitter"]);
  f.sql.close();
});
test("a request names known kinds of post, or none for all of them", () => {
  expect(parseKinds(null)).toBeUndefined();
  expect(parseKinds("video,mixed,video")).toEqual(["video", "mixed"]);
  expect(() => parseKinds("")).toThrow("Invalid post kind");
  expect(() => parseKinds("video,reel")).toThrow("Invalid post kind");
});
test("a post keeps one small picture, which the list and the overview's marks point to", async () => {
  const f = fixture();
  f.sql.query("UPDATE publisher_jobs SET payload=?").run(JSON.stringify({ title: "Clip", kind: "video", media: [] }));
  f.sql.query("UPDATE publisher_targets SET finished_at=10").run();
  f.target("youtube");
  f.sql.query("UPDATE publisher_targets SET url='https://youtu.be/abcdefghijk' WHERE platform='youtube'").run();
  expect((await analyticsPage(f.db, null)).posts[0].thumbnail).toBeNull();
  expect((await analyticsOverview(f.db, 0)).videos[0].thumbnail).toBe(
    "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
  );
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  expect(await storeThumbnail(f.db, f.job, "image/jpeg", jpeg.buffer)).toBe(true);
  const first = await readThumbnail(f.db, f.job);
  expect(first).toEqual({ type: "image/jpeg", data: jpeg });
  // A newer one replaces it, under a new address.
  await Bun.sleep(2);
  expect(await storeThumbnail(f.db, f.job, "image/webp", new Uint8Array([1, 2]).buffer)).toBe(true);
  expect((await readThumbnail(f.db, f.job))?.type).toBe("image/webp");
  const saved = (await analyticsPage(f.db, null)).posts[0].thumbnail as number;
  expect(saved).toBeGreaterThan(0);
  expect((await analyticsOverview(f.db, 0)).videos[0].thumbnail).toBe(`/api/publisher/thumbnails/${f.job}?v=${saved}`);
  expect(await storeThumbnail(f.db, crypto.randomUUID(), "image/jpeg", jpeg.buffer)).toBe(false);
  expect(await readThumbnail(f.db, crypto.randomUUID())).toBeNull();
  await expect(storeThumbnail(f.db, f.job, "image/svg+xml", jpeg.buffer)).rejects.toThrow("JPEG, WebP or PNG");
  await expect(storeThumbnail(f.db, f.job, "image/jpeg", new ArrayBuffer(0))).rejects.toThrow("200 KB");
  await expect(storeThumbnail(f.db, f.job, "image/jpeg", new ArrayBuffer(200_001))).rejects.toThrow("200 KB");
  f.sql.close();
});
test("retention is each destination's latest reading with a watch time, so one missed read doesn't blank it", async () => {
  const f = fixture();
  const youtube = f.target("youtube");
  const tiktok = f.target("tiktok");
  f.target("bluesky");
  f.sql.query("UPDATE publisher_targets SET finished_at=? WHERE id=?").run(5_000, youtube);
  for (const [id, at, metrics] of [
    [youtube, 1_000, { views: 10, average_watch_ms: 9_000, duration_ms: 29_000 }],
    [youtube, 2_000, { views: 40, average_watch_ms: 12_000, duration_ms: 29_000 }],
    [youtube, 3_000, { views: 44 }],
    [tiktok, 1_000, { views: 3, average_watch_ms: 6_060 }],
  ] as const)
    f.sql.query("INSERT INTO publisher_metric_snapshots VALUES(?,?,?)").run(id, at, JSON.stringify(metrics));
  const { retention } = await analyticsOverview(f.db, 0);
  const created = (f.sql.query("SELECT created_at FROM publisher_jobs").get() as { created_at: number }).created_at;
  expect(retention).toEqual([
    { platform: "youtube", at: 5_000, metrics: { views: 40, average_watch_ms: 12_000, duration_ms: 29_000 } },
    { platform: "tiktok", at: created, metrics: { views: 3, average_watch_ms: 6_060 } },
  ]);
  const targets = (await analyticsPage(f.db, null)).posts[0].targets;
  const byPlatform = Object.fromEntries(targets.map((t: any) => [t.platform, t]));
  expect(byPlatform.youtube.metrics).toEqual({ views: 44 });
  expect(byPlatform.youtube.retention).toEqual({ views: 40, average_watch_ms: 12_000, duration_ms: 29_000 });
  expect(byPlatform.bluesky.retention).toBeNull();
  f.sql.close();
});
test("a watch time counts for two days after it was read, then the destination's later readings stand alone", async () => {
  const f = fixture();
  const youtube = f.target("youtube");
  const tiktok = f.target("tiktok");
  const day = 86_400_000;
  for (const [id, at, metrics] of [
    [youtube, 1_000, { views: 10, average_watch_ms: 9_000 }],
    [youtube, 1_000 + 2 * day, { views: 12 }],
    [tiktok, 1_000, { views: 3, average_watch_ms: 6_060 }],
    [tiktok, 1_001 + 2 * day, { views: 5 }],
  ] as const)
    f.sql.query("INSERT INTO publisher_metric_snapshots VALUES(?,?,?)").run(id, at, JSON.stringify(metrics));
  const targets = (await analyticsPage(f.db, null)).posts[0].targets;
  const byPlatform = Object.fromEntries(targets.map((t: any) => [t.platform, t]));
  expect(byPlatform.youtube.retention).toEqual({ views: 10, average_watch_ms: 9_000 });
  expect(byPlatform.tiktok.retention).toBeNull();
  expect((await analyticsOverview(f.db, 0)).retention.map((row) => row.platform)).toEqual(["youtube"]);
  f.sql.close();
});
test("a platform's watch time weighs each video by its views, and an unwatched video says nothing", () => {
  const readings = [
    { platform: "youtube", metrics: { views: 30, average_watch_ms: 10_000, duration_ms: 20_000 } },
    { platform: "youtube", metrics: { views: 10, average_watch_ms: 50_000, duration_ms: 40_000 } },
    { platform: "youtube", metrics: { views: 0, average_watch_ms: 0, duration_ms: 20_000 } },
    { platform: "tiktok", metrics: { views: 3, average_watch_ms: 6_060 } },
    { platform: "bluesky", metrics: { views: 9 } },
    { platform: "instagram", metrics: null },
  ] as const;
  // Top of the stack first, like the chart's key.
  expect(retentionByPlatform(readings as any)).toEqual([
    { platform: "tiktok", average: 6_060, watched: null, videos: 1 },
    // (30·10s + 10·50s) / 40 views, and that watch time over (30·20s + 10·40s) of video.
    { platform: "youtube", average: 20_000, watched: 0.8, videos: 2 },
  ]);
  expect([4_000, 6_060, 59_990, 60_000, 87_833, 3_723_000].map(watchTime)).toEqual([
    "4.0s",
    "6.1s",
    "59.9s",
    "1:00",
    "1:27",
    "62:03",
  ]);
  expect(validMetrics({ views: 3, average_watch_ms: 6_060, duration_ms: 28_075 })).toEqual({
    views: 3,
    average_watch_ms: 6_060,
    duration_ms: 28_075,
  });
});
test("daily views are each day's change, at the middle of the reader's day, with no invented days", () => {
  const day = 86_400_000;
  const changes = [
    { platform: "youtube", day: 100, at: 1, change: 10 },
    { platform: "tiktok", day: 100, at: 2, change: 0 },
    { platform: "youtube", day: 103, at: 3, change: -9 },
    { platform: "instagram", day: 103, at: 4, change: 20 },
  ] as const;
  const series = dailySeries([...changes], -300);
  expect(series).toEqual([
    { at: 100.5 * day + 300 * 60_000, value: 10, coverage: 2, parts: { youtube: 10, tiktok: 0 } },
    { at: 103.5 * day + 300 * 60_000, value: 11, coverage: 2, parts: { youtube: -9, instagram: 20 } },
  ]);
  expect(addUp(series)).toEqual({
    at: series[1].at,
    value: 21,
    coverage: 3,
    parts: { youtube: 1, tiktok: 0, instagram: 20 },
  });
  expect(addUp([])).toEqual({ at: 0, value: 0, coverage: 0, parts: {} });
});
test("a bar's stack can reach below zero when a platform corrects its count, and the axis follows", () => {
  expect(stackExtent({ at: 0, value: 11, coverage: 2, parts: { youtube: -9, instagram: 20 } })).toEqual({
    low: -9,
    high: 20,
  });
  expect(valueTicks(20, -9)).toEqual([-10, 0, 10, 20]);
  expect(valueTicks(0, -3)).toEqual([-3, -2, -1, 0, 1]);
  expect(valueTicks(1000, -9)).toEqual([0, 500, 1000]);
  const point = (at: number) => ({ at, value: 0, coverage: 0, parts: {} });
  expect(dayTicks([point(1), point(2), point(3)])).toEqual([1, 2, 3]);
  const many = dayTicks(Array.from({ length: 200 }, (_, i) => point(i)));
  expect(many.length).toBeLessThanOrEqual(7);
  expect(many[0]).toBe(0);
});
test("the last update reads in plain language at any age", () => {
  const minute = 60_000;
  const now = 1000 * 24 * 60 * minute;
  expect(timeAgo(now - 30_000, now)).toBe("just now");
  expect(timeAgo(now - minute, now)).toBe("1 minute ago");
  expect(timeAgo(now - 59 * minute, now)).toBe("59 minutes ago");
  expect(timeAgo(now - 9 * 60 * minute, now)).toBe("9 hours ago");
  expect(timeAgo(now - 3 * 24 * 60 * minute, now)).toBe("3 days ago");
});
test("videos too close to mark separately share one mark", () => {
  const mark = (at: number) => ({ id: String(at), at, label: "", thumbnail: null });
  const groups = groupMarks([mark(0), mark(3), mark(5), mark(50)], [0, 100]);
  expect(groups.map((group) => group.map((m) => m.at))).toEqual([[0, 3], [5], [50]]);
});
test("metrics preserve unavailable versus zero and never double count views plus impressions", () => {
  expect(metricValue({ views: 10, impressions: 20 }, "exposure")).toBe(20);
  expect(metricValue({ likes: 3 }, "exposure")).toBeNull();
  expect(combined([null, null])).toBeNull();
  expect(combined([null, 0])).toBe(0);
  for (const input of [{ views: -1 }, { views: 1.5 }, { views: "10" }, { views: Infinity }, { bad: 2 }, {}])
    expect(() => validMetrics(input)).toThrow();
  const series = metricSeries(
    [
      { target_id: "a", platform: "youtube", observed_at: 86400000, metrics: { views: 10 } },
      { target_id: "b", platform: "tiktok", observed_at: 86400001, metrics: { views: 20 } },
      { target_id: "a", platform: "youtube", observed_at: 172800000, metrics: { views: 15 } },
    ],
    "exposure",
  );
  expect(series.map((p) => [p.value, p.coverage])).toEqual([
    [30, 2],
    [35, 2],
  ]);
  expect(series.at(-1)?.parts).toEqual({ youtube: 15, tiktok: 20 });
});
test("a repost's counts add to the original's on the same platform instead of replacing them", async () => {
  const series = metricSeries(
    [
      { target_id: "old", platform: "tiktok", observed_at: 0, metrics: { views: 40 } },
      { target_id: "repost", platform: "tiktok", observed_at: 3_600_000, metrics: { views: 5 } },
      { target_id: "old", platform: "tiktok", observed_at: 7_200_000, metrics: { views: 41 } },
    ],
    "exposure",
  );
  expect(series.map((p) => [p.value, p.coverage, p.parts.tiktok])).toEqual([
    [40, 1, 40],
    [45, 2, 45],
    [46, 2, 46],
  ]);
  const f = fixture();
  const [old, repost] = [f.target("tiktok"), f.target("tiktok")];
  f.sql.query("INSERT INTO publisher_metric_snapshots VALUES(?,?,?)").run(old, 1000, JSON.stringify({ views: 40 }));
  f.sql.query("INSERT INTO publisher_metric_snapshots VALUES(?,?,?)").run(repost, 2000, JSON.stringify({ views: 5 }));
  const targets = (await analyticsPage(f.db, null)).posts[0].targets;
  expect(targets.map((t: any) => t.metrics.views)).toEqual([40, 5]);
  expect(new Set((await analyticsSeries(f.db, f.job, 3000)).map((s) => s.target_id))).toEqual(new Set([old, repost]));
  f.sql.close();
});
test("a platform's band only starts once it reports, and every platform has a place in the stack", () => {
  const series = metricSeries(
    [
      { target_id: "a", platform: "youtube", observed_at: 0, metrics: { views: 10 } },
      { target_id: "b", platform: "bluesky", observed_at: 3_600_000, metrics: { likes: 1 } },
      { target_id: "c", platform: "instagram", observed_at: 7_200_000, metrics: { views: 5 } },
    ],
    "exposure",
  );
  expect(series.map((p) => p.parts)).toEqual([{ youtube: 10 }, { youtube: 10, instagram: 5 }]);
  expect([...stackOrder].sort()).toEqual([...platforms].sort());
});
test("chart axes use whole numbers from zero and evenly spaced dates", () => {
  expect(valueTicks(0)).toEqual([0, 1]);
  expect(valueTicks(1)).toEqual([0, 1]);
  expect(valueTicks(4)).toEqual([0, 2, 4]);
  expect(valueTicks(13)).toEqual([0, 5, 10, 15]);
  expect(valueTicks(808)).toEqual([0, 500, 1000]);
  const hour = 3_600_000;
  const start = 1000 * 24 * hour;
  for (const span of [2 * hour, 30 * hour, 10 * 24 * hour, 400 * 24 * hour]) {
    const ticks = timeTicks(start, start + span);
    expect(ticks.length).toBeGreaterThan(0);
    expect(ticks.length).toBeLessThanOrEqual(6);
    for (const tick of ticks) {
      expect(tick).toBeGreaterThanOrEqual(start);
      expect(tick).toBeLessThanOrEqual(start + span);
    }
  }
});
