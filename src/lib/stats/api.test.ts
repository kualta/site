import { expect, test } from "bun:test";
import type { ActivityCacheStore } from "@/lib/activity/types";
import { ownerCookie, siteResponse } from "./api";
import type { StatsNamespace } from "./durable";

const library = {
  channel: { handle: "kualta.dev", name: "kualta" },
  videos: [{ rkey: "3kabc", title: "Snow on the balcony", thumbnail: "https://cdn.example/snow.jpg" }],
  stories: [
    { rkey: "3kstory", date: "2026-11-28T10:00:00Z", kind: "video", src: "", thumbnail: "https://cdn.example/s.jpg" },
  ],
};
const cache = {
  get: async () => JSON.stringify({ at: Date.now(), library }),
  put: async () => {},
} as unknown as ActivityCacheStore;

function stats(answers: Record<string, unknown>) {
  const asked: { route: string; body: any }[] = [];
  const namespace: StatsNamespace = {
    idFromName: (name) => name,
    get: () => ({
      async fetch(request: Request) {
        const route = new URL(request.url).pathname.slice(1);
        asked.push({ route, body: await request.json() });
        return route in answers
          ? Response.json(answers[route])
          : Response.json({ error: "No such visitor" }, { status: 404 });
      },
    }),
  };
  return { namespace, asked };
}

test("the owner's browsers are marked on every kualta.dev host, for beacons only", () => {
  expect(ownerCookie(new URL("https://post.kualta.dev/api/publisher/site"))).toBe(
    "site-owner=1; Domain=kualta.dev; Path=/api/stats; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure",
  );
  expect(ownerCookie(new URL("http://localhost:4321/api/publisher/site"))).toBe(
    "site-owner=1; Path=/api/stats; Max-Age=31536000; HttpOnly; SameSite=Lax",
  );
});

const posts = async () => [{ slug: "fair-play", title: "Fair play" }];

test("the dashboard is asked for the tab's view, and comes back with titles and names", async () => {
  const { namespace, asked } = stats({
    dashboard: {
      videos: [
        { video: "3kabc", kind: "short" },
        { video: "3kstory", kind: "story" },
        { video: "3kgone", kind: "video" },
      ],
      posts: [{ path: "/posts/fair-play" }, { path: "/posts/gone" }],
      tracks: [{ track: "rises-the-moon" }, { track: "gone" }],
      projects: [{ project: "bad-art" }, { project: "fuji" }],
    },
  });
  const response = await siteResponse(
    "site",
    new Request("https://post.kualta.dev/api/publisher/site?days=7&traffic=bots&offset=60&video=3kabc"),
    { stats: namespace, cache, waitUntil: () => {}, posts },
  );
  const board = await response.clone().json();
  expect(board.posts).toEqual([{ path: "/posts/fair-play", title: "Fair play" }, { path: "/posts/gone" }]);
  expect(board.tracks).toEqual([
    { track: "rises-the-moon", title: "rises the moon", artist: "kualta", cover: "/music/covers/rises-the-moon.jpg" },
    { track: "gone" },
  ]);
  // a project's clicks are under its name as an id, and it's shown by its full name
  expect(board.projects).toEqual([
    { project: "bad-art", name: "bad art" },
    { project: "fuji", name: "fuji" },
  ]);
  expect(response.status).toBe(200);
  expect(response.headers.get("Set-Cookie")).toContain("site-owner=1; Domain=kualta.dev");
  expect(asked).toEqual([
    {
      route: "dashboard",
      body: { days: 7, traffic: "bots", filter: { kind: "video", value: "3kabc" }, offset: 60, before: null },
    },
  ]);
  expect((await response.json()).videos).toEqual([
    { video: "3kabc", kind: "short", title: "Snow on the balcony", thumbnail: "https://cdn.example/snow.jpg" },
    { video: "3kstory", kind: "story", title: "Story, Nov 28", thumbnail: "https://cdn.example/s.jpg" },
    { video: "3kgone", kind: "video" },
  ]);
});

test("a visitor's videos are titled too, and bad or unknown requests say so", async () => {
  const { namespace } = stats({
    visitor: {
      visitor: { id: "visitor-0001" },
      views: [{ path: "/posts/fair-play" }, { path: "/" }],
      watches: [
        { video: "3kabc", kind: "video" },
        { video: "rises-the-moon", kind: "track" },
      ],
      clicks: [{ kind: "project", target: "bad-art" }],
    },
  });
  const options = { stats: namespace, cache, waitUntil: () => {}, posts };
  const visitor = await siteResponse("site/visitor", new Request("https://post.kualta.dev/x?id=visitor-0001"), options);
  const detail = await visitor.json();
  expect(detail.views).toEqual([{ path: "/posts/fair-play", title: "Fair play" }, { path: "/" }]);
  expect(detail.watches).toEqual([
    { video: "3kabc", kind: "video", title: "Snow on the balcony", thumbnail: "https://cdn.example/snow.jpg" },
    { video: "rises-the-moon", kind: "track", title: "rises the moon", thumbnail: "/music/covers/rises-the-moon.jpg" },
  ]);
  expect(detail.clicks).toEqual([{ kind: "project", target: "bad-art", name: "bad art" }]);
  expect((await siteResponse("site/visitor", new Request("https://post.kualta.dev/x?id=<x>"), options)).status).toBe(
    400,
  );
  expect((await siteResponse("site", new Request("https://post.kualta.dev/x?offset=9999"), options)).status).toBe(400);
  expect(
    (await siteResponse("site", new Request("https://post.kualta.dev/x", { method: "POST" }), options)).status,
  ).toBe(405);
  expect(
    (await siteResponse("site", new Request("https://post.kualta.dev/x"), { ...options, stats: undefined })).status,
  ).toBe(503);
  const none = stats({});
  const missing = await siteResponse("site/visitor", new Request("https://post.kualta.dev/x?id=visitor-0002"), {
    ...options,
    stats: none.namespace,
  });
  expect(missing.status).toBe(404);
});
