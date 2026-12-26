import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.argv[2] ?? "http://127.0.0.1:8787";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });

async function ready(page, path) {
  await page.waitForFunction(
    (path) => {
      if (location.pathname !== path || document.querySelector("html[data-slide], html[data-page-drag]")) return false;
      const map = document.querySelector("[data-screens]");
      if (!map) return true;
      const track = document.querySelector("[data-feed-track]");
      const deck = document.querySelector("[data-screen-deck]");
      const feed = document.querySelector("#activity");
      return (
        map.scrollLeft === (path === "/projects" ? 0 : map.clientWidth) &&
        Math.abs(deck.scrollTop - (path === "/links" ? deck.clientHeight - deck.scrollHeight : 0)) <= 1 &&
        scrollY === (path === "/feed" || path === "/posts" ? feed.offsetTop : 0) &&
        track.scrollLeft === (path === "/posts" ? track.clientWidth : 0)
      );
    },
    path,
    { timeout: 4000 },
  );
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
  assert.equal(await page.locator("[data-feed-pane][data-active]").getAttribute("data-feed-pane"), "articles");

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
  console.log("Horizontal wheel, touch edges, nested scrolling and reduced motion passed");
} finally {
  await browser.close();
}
