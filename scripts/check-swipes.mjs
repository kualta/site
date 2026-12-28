import assert from "node:assert/strict";
import { chromium, webkit } from "playwright";

const origin = process.argv[2] ?? "http://127.0.0.1:8787";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });

async function ready(page, path) {
  await page.waitForFunction(
    (path) => {
      if (location.pathname !== path || document.querySelector("html[data-slide], html[data-page-drag]")) return false;
      const map = document.querySelector("[data-screens]");
      if (!map) return !path.startsWith("/posts/") || scrollY === 0;
      const track = document.querySelector("[data-feed-track]");
      const deck = document.querySelector("[data-screen-deck]");
      const feed = document.querySelector("#activity");
      // Chrome can reach the final pixel one frame before scrollend switches the active pane.
      const active = track.querySelector("[data-feed-pane][data-active]");
      return (
        map.scrollLeft === (path === "/projects" ? 0 : path === "/music" ? 2 : 1) * map.clientWidth &&
        Math.abs(deck.scrollTop - (path === "/links" ? deck.clientHeight - deck.scrollHeight : 0)) <= 1 &&
        scrollY === (path === "/feed" || path === "/posts" ? feed.offsetTop : 0) &&
        track.scrollLeft === (path === "/posts" ? track.clientWidth : 0) &&
        active?.dataset.feedPane === (path === "/posts" ? "articles" : "all") &&
        !active.inert
      );
    },
    path,
    { timeout: 4000 },
  );
}

async function mobileControls(page) {
  const controls = await page.locator(".map-toggle, [data-mobile-way], .theme-corner button").evaluateAll((items) =>
    items.map((item) => {
      const { x, y, width, height } = item.getBoundingClientRect();
      return { x, y, width, height, hit: item.contains(document.elementFromPoint(x + width / 2, y + height / 2)) };
    }),
  );
  assert.equal(controls.length, 6);
  for (const { x, y, width, height, hit } of controls) {
    assert(hit && width >= 44 && height >= 44);
    assert(x >= 0 && x + width <= page.viewportSize().width && y === controls[0].y);
  }
  assert.equal(
    await page
      .locator(".site-corners:visible, .screen-link:visible, .screen-return:visible, .feed-back-top:visible")
      .count(),
    0,
  );
  return controls;
}

async function shortPhone() {
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
  const session = await page.context().newCDPSession(page);
  const touch = (type, y) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x: 106, y }] });
  async function drag(...ys) {
    await touch("touchStart", ys[0]);
    for (const y of ys.slice(1)) {
      await page.waitForTimeout(25);
      await touch("touchMove", y);
    }
  }

  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-feed-pane][inert]", { state: "attached" });
  const controls = await mobileControls(page);
  // A slight wobble on lift and another finger landing during the glide must still leave a full screen.
  await drag(220, 260, 320, 319);
  await touch("touchEnd");
  await touch("touchStart", 210);
  await touch("touchCancel");
  await ready(page, "/links");
  assert.deepEqual(await mobileControls(page), controls);
  const contacts = page.locator("[data-contacts-scroll]");
  assert(await contacts.evaluate((el) => el.scrollHeight > el.clientHeight));
  await drag(425, 361, 294, 181, 94);
  await touch("touchEnd");
  await page.waitForFunction(() => {
    const el = document.querySelector("[data-contacts-scroll]");
    return el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
  });
  await ready(page, "/links");
  await drag(319, 292, 244);
  await touch("touchEnd");
  await ready(page, "/");

  // The second touch can hit Home before the first slide finishes. It belongs to the feed.
  await drag(401, 356);
  await touch("touchEnd");
  await swipe(page, 280, 40, 90);
  await ready(page, "/posts");
  await swipe(page, 40, 280);
  await ready(page, "/feed");

  // A delayed scroll of the row above the feed used to disable both axes.
  await page.locator("[data-screens]").evaluate((map) => {
    map.scrollLeft = 0;
  });
  await ready(page, "/feed");
  assert.equal(await page.locator("#activity").evaluate((feed) => feed.inert), false);
  await page.locator("[data-active] [data-activity-list]").evaluate((list) => {
    list.style.minHeight = "2000px";
  });
  // Collapsing browser controls must not consume the first short scroll over a feed card.
  await touch("touchStart", 435);
  for (let i = 1; i <= 8; i++) {
    await page.waitForTimeout(30);
    await touch("touchMove", 435 - i * 10);
    await page.setViewportSize({ width: 320, height: 568 + i * 10 });
  }
  await touch("touchEnd");
  await page.waitForFunction(() => document.querySelector("#activity").getBoundingClientRect().top < -40);
  assert.deepEqual(await mobileControls(page), controls);
  await page.locator('[data-feed-filter="articles"]').tap();
  await page.waitForSelector('[data-feed-pane="articles"][data-active]');
  await swipe(page, 40, 280);
  await page.waitForSelector('[data-feed-pane="all"][data-active]');
  const top = await page.locator("#activity").evaluate((feed) => feed.getBoundingClientRect().top);
  assert(top < -40);
  await swipe(page, 40, 280);
  await page.waitForFunction(
    () => location.pathname.startsWith("/stories") && !document.querySelector("html[data-slide]"),
  );
  await swipe(page, 280, 40, 90);
  await page.waitForFunction(
    (top) =>
      location.pathname === "/feed" &&
      !document.querySelector("html[data-slide]") &&
      Math.abs(document.querySelector("#activity").getBoundingClientRect().top - top) <= 1,
    top,
  );
  await drag(160, 245, 330);
  await touch("touchEnd");
  await ready(page, "/feed");
  // Releasing the saved height on an instant return must not pull the feed back into view.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("link", { name: "Go back up" }).tap();
  await ready(page, "/");
  assert.equal(await page.locator("[data-screens]").evaluate((map) => map.clientHeight), 648);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 320, height: 568 });

  await page.getByRole("button", { name: "Open site map" }).tap();
  const map = page.getByRole("navigation", { name: "Site map" });
  assert.equal(await map.getByRole("link").count(), 9);
  await map.getByRole("link", { name: "articles" }).tap();
  await ready(page, "/posts");
  await page.evaluate(() => window.scrollBy({ top: 110, behavior: "instant" }));
  await page.waitForTimeout(150);
  await drag(114, 202, 290, 378, 466);
  await page.waitForTimeout(120);
  assert.equal(await page.evaluate(() => document.querySelector("#activity").getBoundingClientRect().top), 0);
  await touch("touchMove", 385);
  await touch("touchEnd");
  await page.waitForFunction(() => document.querySelector("#activity").getBoundingClientRect().top < -10);
  // Momentum stops at the header. The next swipe from there goes home.
  for (const depth of [120, 310]) {
    await page.evaluate(
      (by) => window.scrollTo({ top: document.querySelector("#activity").offsetTop + by, behavior: "instant" }),
      depth,
    );
    await page.waitForTimeout(150);
    await drag(90, 206, 322, 438, 554);
    await touch("touchEnd");
    await page.waitForTimeout(550);
    await ready(page, "/posts");
  }
  await drag(174, 245, 300);
  await touch("touchEnd");
  await ready(page, "/");

  await page.getByRole("button", { name: "Open site map" }).tap();
  await map.getByRole("link", { name: "articles" }).tap();
  await ready(page, "/posts");
  // The first swipe back still works while the article is decelerating.
  const article = await page.locator("[data-next-article]").getAttribute("href");
  await swipe(page, 286, 24);
  await ready(page, article);
  await drag(445, 384, 290, 165);
  await touch("touchEnd");
  await page.waitForTimeout(60);
  await swipe(page, 24, 286);
  await ready(page, "/posts");
  await page.getByRole("link", { name: "Go back up" }).tap();
  await ready(page, "/");

  // When the viewport shrinks during a slide, the old destination is now partway through the feed.
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => scrollY > 0);
  await page.setViewportSize({ width: 568, height: 320 });
  await ready(page, "/feed");
  await page.setViewportSize({ width: 320, height: 568 });
  await ready(page, "/feed");
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto(`${origin}/kaomoji`, { waitUntil: "domcontentloaded" });
  assert(await page.locator(".kaomoji-results-scroll").evaluate((el) => el.clientHeight > 100));
  await page.getByRole("button", { name: "Open site map" }).tap();
  assert.equal(await page.locator("#touch-map [aria-current]").getAttribute("href"), "/kaomoji");
  await page.locator('#touch-map a[href="/projects"]').tap();
  await ready(page, "/projects");
  await page.locator('[data-mobile-way="right"]').tap();
  await ready(page, "/");
  await swipe(page, 378, 160, 24);
  await ready(page, "/music");
  await page.close();
}

async function webkitFeed() {
  const engine = await webkit.launch({ executablePath: process.env.WEBKIT_PATH });
  try {
    // WebKit's wheel input needs desktop mode. Use a touch viewport at phone width.
    const page = await engine.newPage({ viewport: { width: 393, height: 724 }, hasTouch: true });
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-feed-pane][inert]", { state: "attached" });
    await page.locator("[data-active] [data-activity-list]").evaluate((list) => {
      list.style.minHeight = "2000px";
    });
    const controls = await mobileControls(page);
    await page.getByRole("link", { name: "Jump to recent activity" }).tap();
    await ready(page, "/feed");
    await page.mouse.move(195, 480);
    await page.mouse.wheel(0, 240);
    await page.waitForFunction(() => document.querySelector("#activity").getBoundingClientRect().top < -150);
    assert.deepEqual(await mobileControls(page), controls);
    await page.getByRole("link", { name: "Go back up" }).tap();
    await ready(page, "/");
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorX), "none");
  } finally {
    await engine.close();
  }
}

async function swipe(page, from, to, y = 300) {
  const session = await page.context().newCDPSession(page);
  const touch = (type, x) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y }] });
  await touch("touchStart", from);
  for (const fraction of [0.1, 0.3, 0.6, 1]) {
    await page.waitForTimeout(20);
    await touch("touchMove", from + (to - from) * fraction);
  }
  await touch("touchEnd");
  await session.detach();
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`${origin}/links`);
  await page.waitForSelector("[data-feed-pane][inert]", { state: "attached" });
  await page.mouse.move(300, 300);
  await page.mouse.wheel(60, 0);
  await ready(page, "/join");

  // The browser must not pick up even the first pixel in a direction with no exit.
  assert.deepEqual(
    await page.evaluate(() => {
      const wheel = (deltaX, deltaY = 0, ctrlKey = false) => {
        const event = new WheelEvent("wheel", { deltaX, deltaY, ctrlKey, bubbles: true, cancelable: true });
        document.body.dispatchEvent(event);
        return event.defaultPrevented;
      };
      return [
        getComputedStyle(document.documentElement).overscrollBehaviorX,
        wheel(1),
        wheel(50),
        wheel(0, 10),
        wheel(10, 0, true),
      ];
    }),
    ["none", true, true, false, false],
  );

  const strip = await page.evaluateHandle(() => {
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;top:100px;left:50px;width:200px;overflow:auto";
    box.innerHTML = '<div style="width:600px;height:80px"></div>';
    document.body.append(box);
    return box;
  });
  await strip.hover();
  await page.mouse.wheel(60, 0);
  await page.waitForFunction((strip) => strip.scrollLeft > 0, strip);
  assert.equal(
    await strip.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
      return el.dispatchEvent(new WheelEvent("wheel", { deltaX: 50, bubbles: true, cancelable: true }));
    }),
    false,
    "the same strip must not hand its overscroll to history",
  );
  await strip.evaluate((el) => el.remove());
  await page.mouse.move(300, 300);
  await page.mouse.wheel(-60, 0);
  await ready(page, "/links");
  await page.keyboard.press("ArrowDown");
  await ready(page, "/");
  await page.keyboard.press("ArrowDown");
  await ready(page, "/feed");
  await page.mouse.wheel(60, 0);
  await ready(page, "/posts");

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phone.goto(`${origin}/links`);
  await phone.waitForSelector("[data-feed-pane][inert]", { state: "attached" });
  await swipe(phone, 387, 125);
  await ready(phone, "/join");
  await swipe(phone, 387, 125);
  await ready(phone, "/join");
  await swipe(phone, 3, 275);
  await ready(phone, "/links");
  await phone.keyboard.press("ArrowDown");
  await ready(phone, "/");
  await swipe(phone, 3, 275);
  await ready(phone, "/projects");
  await swipe(phone, 387, 125);
  await ready(phone, "/");
  await phone.emulateMedia({ reducedMotion: "reduce" });
  await phone.keyboard.press("ArrowDown");
  await ready(phone, "/feed");
  await swipe(phone, 387, 125);
  await ready(phone, "/posts");
  await swipe(phone, 3, 275);
  await ready(phone, "/feed");
  await swipe(phone, 387, 125, 70);
  await ready(phone, "/posts");
  const article = await phone.locator("[data-next-article]").getAttribute("href");
  await swipe(phone, 387, 125);
  await ready(phone, article);
  await swipe(phone, 3, 275);
  await ready(phone, "/posts");
  // The right arrow follows the visible article. The left one returns to the same reading position.
  await phone.evaluate(() => scrollBy({ top: 900, behavior: "instant" }));
  await phone.waitForFunction((first) => document.querySelector("[data-next-article]").pathname !== first, article);
  const next = await phone.locator("[data-next-article]").getAttribute("href");
  const position = await phone.evaluate(() => scrollY);
  await phone.locator('[data-mobile-way="right"]').tap();
  await ready(phone, next);
  await phone.locator('[data-mobile-way="left"]').tap();
  await phone.waitForFunction((y) => location.pathname === "/posts" && Math.abs(scrollY - y) <= 1, position);
  await shortPhone();
  await webkitFeed();
  console.log("Feed scrolling, swipes, touch edges, reversals, rotation, tap navigation and reduced motion passed");
} finally {
  await browser.close();
}
