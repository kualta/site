import { expect, test } from "bun:test";
import { hitFrom, readBeacon, sourceOf, withoutCampaignTags } from "./hit";

const beacon = {
  view: "view-0001-abcd",
  visitor: "visitor-0001-abcd",
  path: "/videos/3kabc?t=1#x",
  referrer: "https://t.co/xyz",
  campaign: null,
  medium: "Social",
  content: " post-1 ",
  screen: "390x844",
  timezone: "Europe/Berlin",
  language: "de-DE",
  languages: 2,
  webdriver: false,
  bluesky: "Someone.bsky.social",
  seen: 42_000.4,
  depth: 140,
  active: 30_000.6,
  progress: 96.4,
  words: 1210,
  interacted: true,
  watches: [
    { video: "3kabc", kind: "video", played: 31.26, covered: 29.9, duration: 60 },
    { video: "dreaming", kind: "track", played: 12, covered: 12, duration: 200 },
    { video: "bad key!", kind: "video", played: 1, covered: 1, duration: 1 },
    { video: "3kdef", kind: "tv", played: 1, covered: 1, duration: 1 },
  ],
  clicks: [
    { kind: "project", target: "fuji", count: 2 },
    { kind: "project", target: "fuji", count: 0 },
    { kind: "ad", target: "fuji", count: 1 },
    { kind: "project", target: "<a>", count: 1 },
  ],
};

test("reads a beacon, clamping what it measured and dropping what it can't trust", () => {
  expect(readBeacon(beacon)).toEqual({
    ...beacon,
    path: "/videos/3kabc",
    bluesky: "someone.bsky.social",
    content: "post-1",
    seen: 42_000,
    depth: 100,
    active: 30_001,
    progress: 96,
    watches: [
      { video: "3kabc", kind: "video", played: 31.3, covered: 29.9, duration: 60 },
      { video: "dreaming", kind: "track", played: 12, covered: 12, duration: 200 },
    ],
    clicks: [{ kind: "project", target: "fuji", count: 2 }],
  });
  expect(readBeacon({ ...beacon, view: "x" })).toBeNull();
  expect(readBeacon({ ...beacon, path: "https://elsewhere" })).toBeNull();
  expect(readBeacon("nope")).toBeNull();
  expect(readBeacon({ ...beacon, bluesky: "<script>" })?.bluesky).toBeNull();
  // a page that isn't a post has no progress or words, and an old page sends no clicks
  const { progress: _, words: __, clicks: ___, ...plain } = beacon;
  expect(readBeacon(plain)).toMatchObject({ progress: null, words: null, active: 30_001, clicks: [] });
  expect(readBeacon({ ...beacon, progress: 400 })?.progress).toBe(100);
  // a page left from an older script sends no utm_medium or utm_content
  const { medium: ____, content: _____, ...untagged } = beacon;
  expect(readBeacon(untagged)).toMatchObject({ medium: null, content: null });
});

test("outbound clicks keep only external web destinations, without credentials, queries or fragments", () => {
  const clicks = [
    "https://user:secret@GitHub.com/kualta/site?token=private#readme",
    "http://kualta.dev.example/path",
    "https://preview.example/internal",
    "https://kualta.dev/",
    "https://post.kualta.dev/site",
    "https://www.kualta.com/",
    "/links",
    "mailto:hello@example.com",
    "javascript:alert(1)",
    `https://example.com/${"a".repeat(300)}`,
  ].map((target) => ({ kind: "outbound", target, count: 1 }));
  expect(readBeacon({ ...beacon, clicks }, "preview.example")?.clicks).toEqual([
    { kind: "outbound", target: "https://github.com/kualta/site", count: 1 },
    { kind: "outbound", target: "http://kualta.dev.example/path", count: 1 },
  ]);
});

test("a visit's source is its campaign, or the site that sent it, never the site itself", () => {
  expect(sourceOf("https://t.co/abc", null, "kualta.dev")).toBe("x.com");
  expect(sourceOf("https://www.google.co.uk/", null, "kualta.dev")).toBe("google.com");
  expect(sourceOf("https://l.instagram.com/?u=x", null, "kualta.dev")).toBe("instagram.com");
  expect(sourceOf("https://news.ycombinator.com/item?id=1", null, "kualta.dev")).toBe("news.ycombinator.com");
  expect(sourceOf("https://kualta.dev/videos", null, "kualta.dev")).toBeNull();
  expect(sourceOf("https://post.kualta.dev/", null, "kualta.dev")).toBeNull();
  expect(sourceOf("http://localhost:4321/", null, "localhost")).toBeNull();
  expect(sourceOf("https://t.co/abc", "Newsletter", "kualta.dev")).toBe("newsletter");
  expect(sourceOf("not a url", null, "kualta.dev")).toBeNull();
});

test("a hit adds where the request came from and what its browser gave away", async () => {
  const request = new Request("https://kualta.dev/api/stats", {
    method: "POST",
    headers: { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)", "CF-Connecting-IP": "203.0.113.9" },
  });
  Object.assign(request, {
    cf: { country: "DE", city: "Berlin", region: "Berlin", asn: 15169, asOrganization: "Google LLC" },
  });
  const parsed = readBeacon(beacon);
  if (!parsed) throw new Error("Expected a valid beacon");
  const hit = await hitFrom(request, parsed, 1_000);
  expect(hit).toMatchObject({
    at: 1_000,
    source: "x.com",
    medium: "social",
    content: "post-1",
    country: "DE",
    city: "Berlin",
    network: "Google LLC",
    bot: "Google",
    cloud: true,
  });
  expect(hit.address).toMatch(/^[0-9a-f]{16}$/);

  const driven = await hitFrom(
    new Request("https://kualta.dev/api/stats", {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/131" },
    }),
    { ...parsed, webdriver: true },
  );
  expect(driven.bot).toBe("Automated browser");
});

test("takes the utm_ tags out of an address and keeps everything else as it was", () => {
  expect(withoutCampaignTags("https://kualta.dev/feed?utm_source=bsky&utm_medium=social&utm_content=post-1")).toBe(
    "/feed",
  );
  expect(withoutCampaignTags("https://kualta.dev/feed?tab=videos&utm_source=bsky&q=a+b%20c#comments")).toBe(
    "/feed?tab=videos&q=a+b%20c#comments",
  );
  expect(withoutCampaignTags("https://kualta.dev/?UTM_Source=x&ref=friend")).toBe("/?ref=friend");
  expect(withoutCampaignTags("https://kualta.dev/feed?utm_source=bsky#top")).toBe("/feed#top");
  expect(withoutCampaignTags("https://kualta.dev/feed?tab=videos#top")).toBeNull();
  expect(withoutCampaignTags("https://kualta.dev/feed")).toBeNull();
  expect(withoutCampaignTags("not a url")).toBeNull();
});
