// Run after bun run build. Serve the compiled Worker and its assets with a fixed set of public Bluesky posts.
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";
import { chromium, webkit } from "playwright";

const origin = "https://kualta.dev";
const did = "did:plc:jhvnnnd3adml7t6anu3ay7ip";
function photo(key, hours) {
  const uri = `at://${did}/app.bsky.feed.post/${key}`;
  const src = `https://cdn.bsky.app/fixture/${key}@jpeg`;
  return {
    uri,
    author: { did, handle: "kualta.dev" },
    record: { createdAt: new Date(Date.now() - hours * 3_600_000).toISOString(), tags: ["pinkleapStory"] },
    embed: { $type: "app.bsky.embed.images#view", images: [{ alt: key, thumb: src, fullsize: src }] },
  };
}
const feed = [photo("last", 1), photo("live", 2), photo("earlier", 72)].map((post) => ({ post }));
const old = photo("archived", 300);
const colon = photo("archived:other", 320);
const modules = (await readdir("dist/server", { recursive: true }))
  .filter((file) => file.endsWith(".mjs"))
  .sort((a, b) => (a === "entry.mjs" ? -1 : b === "entry.mjs" ? 1 : a.localeCompare(b)))
  .map((file) => ({ type: "ESModule", path: resolve("dist/server", file) }));
const mf = new Miniflare({
  modules,
  modulesRoot: resolve("dist/server"),
  compatibilityDate: "2026-05-18",
  compatibilityFlags: ["nodejs_compat"],
  kvNamespaces: ["SESSION", "ACTIVITY_CACHE"],
  outboundService(request) {
    const url = new URL(request.url);
    if (url.pathname.endsWith("getAuthorFeed")) return Response.json({ feed });
    return Response.json({ posts: [old, colon].filter((post) => url.searchParams.get("uris") === post.uri) });
  },
});
async function check(engine, mobile) {
  const browser = await engine.launch({ executablePath: process.env[`${engine.name().toUpperCase()}_PATH`] });
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: mobile ? "reduce" : "no-preference",
  });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.routeWebSocket("**/*", () => {});
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "public.api.bsky.app")
      return route.fulfill({
        json: { feed: [...feed, { post: old }] },
        headers: { "access-control-allow-origin": "*" },
      });
    if (url.hostname === "cdn.bsky.app")
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"/>',
      });
    if (url.origin !== origin || route.request().method() !== "GET") return route.abort();
    if (/^\/(stories|feed|activity)(\/|$)/.test(url.pathname)) {
      const response = await mf.dispatchFetch(url.href);
      return route.fulfill({ status: response.status, contentType: "text/html", body: await response.text() });
    }
    if (url.pathname.startsWith("/_astro/")) return route.fulfill({ path: `dist/client${url.pathname}` });
    return route.abort();
  });
  const at = async (key) => {
    await page.waitForURL(`${origin}/stories/${key}`);
    await page.locator(`[data-story-media] img[alt="${key}"]`).waitFor();
  };
  const viewer = page.locator("[data-story-viewer]");
  try {
    await page.goto(`${origin}/stories`);
    await at("live");
    const length = () => page.evaluate(() => history.length);
    const before = await length();
    await page.keyboard.press("ArrowLeft");
    await at("earlier");
    await page.reload();
    await at("earlier");
    assert.equal(
      await page.locator('meta[property="og:image"]').getAttribute("content"),
      "https://cdn.bsky.app/fixture/earlier@jpeg",
    );
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), page.url());
    // With reduced motion the next story waits for a tap. Otherwise the photo advances on its own.
    if (mobile) {
      const frame = page.locator("[data-story-playing] [data-story-frame]");
      const box = await frame.boundingBox();
      await frame.tap({ position: { x: box.width * 0.8, y: box.height / 2 } });
    }
    await at("live");
    if (mobile) {
      // Only the outer edge of the next story is exposed beside the one that's playing.
      const frame = await page.locator("[data-story-playing] [data-story-frame]").boundingBox();
      assert(page.viewportSize().width - frame.x - frame.width >= 43);
      await page.touchscreen.tap(frame.x + frame.width + 22, frame.y + frame.height / 2);
    } else await page.locator('[data-story-slide][href="/stories/last"]').click();
    await at("last");
    assert.equal(await length(), before);

    // Exercise the calendar switch without logging into Bluesky in this fixture.
    const toggle = () => page.locator("[data-calendar-switch]").evaluate((button) => button.click());
    await toggle();
    await page.waitForURL(`${origin}/stories`);
    await page.locator(".story-date-has").first().click();
    await at("archived");
    await page.keyboard.press("ArrowRight");
    await at("earlier");
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    assert.equal(page.url(), `${origin}/stories`);
    await toggle();
    await at("last");

    await page.goto(`${origin}/stories/archived`);
    await at("archived");
    assert.equal(await page.locator("[data-story-slide]").count(), 1);
    assert.equal((await page.goto(`${origin}/stories/deleted`)).status(), 404);
    assert.equal(await page.locator("[data-story-slide]").count(), 0);

    await page.goto(`${origin}/feed?source=test#activity`);
    const avatar = page.locator("[data-story-avatar] button");
    await avatar.waitFor();
    const from = page.url();
    const entries = await length();
    await avatar.click();
    await at("live");
    await page.keyboard.press("ArrowRight");
    await at("last");
    assert.equal(await length(), entries + 1);
    await page.goBack();
    await viewer.waitFor({ state: "hidden" });
    assert.equal(page.url(), from);
    await page.goForward();
    await at("last");
    await page.goBack();
    await avatar.waitFor();
    assert.equal(page.url(), from);
    await page.waitForFunction(() => document.documentElement.dataset.slide === undefined);
    await avatar.click();
    await at("live");
    await viewer.locator("[data-story-close]").click();
    await viewer.waitFor({ state: "hidden" });
    assert.equal(page.url(), from);
    assert.deepEqual(errors, []);
    console.log(engine.name(), mobile ? "mobile" : "desktop", "story links passed");
  } catch (error) {
    console.error(
      page.url(),
      await page
        .locator("body")
        .innerText()
        .then((text) => text.slice(0, 250)),
      errors,
    );
    throw error;
  } finally {
    await browser.close();
  }
}
try {
  assert.equal((await mf.dispatchFetch(`${origin}/stories/archived%3Aother`)).status, 200);
  await check(chromium, false);
  await check(webkit, true);
} finally {
  await mf.dispose();
}
