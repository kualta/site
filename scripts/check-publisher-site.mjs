import assert from "node:assert/strict";
import path from "node:path";

// The ids scripts/browser-fixtures/site.mjs answers with.
const PERSON = "visitor-site-0001";
const VIDEO_TITLE = "Grading log footage on a laptop";

async function checkClicks(browser, composer) {
  const page = await browser.newPage();
  try {
    await page.route("**/api/stats", (route) => route.fulfill({ status: 204 }));
    const beacon = () => page.waitForRequest("**/api/stats");
    const opening = beacon();
    await page.goto(new URL("site-stats.html", composer).href);
    assert.deepEqual((await opening).postDataJSON().clicks, []);
    await page.getByText("Internal").click();
    await page.getByText("Email").click();
    await page.getByText("Project").click();
    const post = page.getByText("Post");
    await post.click({ button: "middle" });
    await post.press("Enter");
    await post.evaluate((link) => link.click());
    const leaving = beacon();
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    assert.deepEqual((await leaving).postDataJSON().clicks, [
      { kind: "project", target: "site", count: 1 },
      { kind: "outbound", target: "https://github.com/kualta/site", count: 1 },
      { kind: "outbound", target: "https://example.com/post", count: 2 },
    ]);
  } finally {
    await page.close();
  }
}

/**
 * The Site tab against the mocked stats (scripts/browser-fixtures/site.mjs): people by default with the bots and unsure
 * visitors said to be left out, each kind of traffic on its own and all of them stacked with a key, the period by the
 * hour for today, the visitors list narrowed by a page, a video, a source or a country, and a visitor opening to their
 * pages and what they watched. Everything it shows is in its address, and the page never scrolls sideways.
 */
export async function checkSite(browser, { composer, shots }) {
  await checkClicks(browser, composer);
  for (const [width, name, theme] of [
    [1280, "desktop", "dark"],
    [390, "mobile", "light"],
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
    const address = () => {
      const url = new URL(page.url());
      return url.pathname + url.search;
    };
    const who = page.getByRole("heading", { level: 2 }).filter({ hasText: /^Who / });
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

    await page.goto(`${composer}/site?theme=${theme}`);
    await page.getByRole("heading", { name: "Who visited" }).waitFor();
    assert.equal(await page.title(), "site · kualta");
    assert.equal(await page.getByRole("tab", { name: "Site", exact: true }).getAttribute("aria-selected"), "true");
    const traffic = page.getByRole("group", { name: "Traffic" });
    assert.equal(await traffic.getByRole("button", { name: "People" }).getAttribute("aria-pressed"), "true");
    const overview = page.getByRole("region", { name: "Visitors" });
    await overview.getByText(/people in the last 30 days · [\d,]+ unsure and [\d,]+ bots left out/).waitFor();
    await overview.locator(".recharts-bar-rectangle").first().waitFor();
    // one kind of traffic needs no key
    assert.equal(await overview.getByRole("list", { name: "Key" }).count(), 0);
    for (const fact of ["Page views", "Post reads", "Read time", "Watch time", "Listen time", "Project clicks"])
      await overview.getByText(fact, { exact: true }).waitFor();
    for (const heading of ["Posts", "Pages", "Videos", "Music", "Projects", "Outbound links", "Sources", "Countries"])
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
    // each country by its flag, which a screen reader leaves to the name; one with no country has none
    const flags = page.getByRole("region", { name: "Countries" }).locator(".publisher-site-flag");
    assert.deepEqual(await flags.allInnerTexts(), ["🇩🇪", "🇺🇸", "🇯🇵", "🇬🇧"]);
    await page.getByRole("button", { name: "Who visited from Germany", exact: true }).waitFor();
    await page
      .getByRole("button", { name: /@someone\.bsky\.social/ })
      .locator(".publisher-site-flag")
      .waitFor();
    await page.getByRole("button", { name: `Who watched ${VIDEO_TITLE}` }).waitFor();
    assert.ok(await fits(), "the Site tab scrolls sideways");
    if (shots) await page.screenshot({ path: path.join(shots, `site-tab-${name}.png`), fullPage: true });

    // Bots on their own, each with why it is one.
    await traffic.getByRole("button", { name: "Bots" }).click();
    await overview.getByText(/bots in the last 30 days · [\d,]+ people and [\d,]+ unsure left out/).waitFor();
    assert.equal(address(), "/publisher.html/site?traffic=bots");
    await page.getByText("Bot · Google").waitFor();
    await page.getByText("Bot · Cloud network, never interacted").waitFor();
    for (const none of ["No posts opened", "No videos played", "No music played", "No project clicked", "No outbound link clicked"])
      await page.getByText(`${none} in the last 30 days.`).waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, `site-bots-${name}.png`), fullPage: true });

    // All of it stacked, with a key and each visitor's verdict.
    await traffic.getByRole("button", { name: "All" }).click();
    const key = overview.getByRole("list", { name: "Key" });
    await key.waitFor();
    assert.deepEqual(await key.getByRole("listitem").allInnerTexts(), ["People", "Unsure", "Bots"]);
    await page.getByText("Unsure · Never interacted").waitFor();
    await page.getByText("Person · VPN or cloud network").waitFor();
    await traffic.getByRole("button", { name: "People" }).click();
    assert.equal(address(), "/publisher.html/site");

    // Today, by the hour.
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "Today" }).click();
    await overview.getByText(/people today/).waitFor();
    assert.equal(address(), "/publisher.html/site?days=1");
    await page.getByRole("group", { name: "Period" }).getByRole("button", { name: "30d" }).click();

    // Who opened a page, watched a video, came from a site or a country; and everyone again.
    await page.getByRole("button", { name: "Who opened /videos", exact: true }).click();
    await page.getByRole("heading", { name: "Who opened /videos", exact: true }).waitFor();
    assert.equal(address(), "/publisher.html/site?page=%2Fvideos");
    assert.equal(
      await page.getByRole("button", { name: "Who opened /videos", exact: true }).getAttribute("aria-pressed"),
      "true",
    );
    await page.getByRole("button", { name: "Everyone" }).click();
    await page.getByRole("heading", { name: "Who visited" }).waitFor();
    await page.getByRole("button", { name: `Who watched ${VIDEO_TITLE}` }).click();
    await page.getByRole("heading", { name: `Who watched “${VIDEO_TITLE}”` }).waitFor();
    // who read a post through, listened to a track, clicked a project
    await page.getByRole("button", { name: "Who read Fair play" }).click();
    await page.getByRole("heading", { name: "Who read “Fair play”" }).waitFor();
    assert.equal(address(), "/publisher.html/site?read=%2Fposts%2Ffair-play");
    await page.getByRole("button", { name: "Who listened to rises the moon" }).click();
    await page.getByRole("heading", { name: "Who listened to “rises the moon”" }).waitFor();
    await page.getByRole("button", { name: /Tokyo, Japan/ }).waitFor();
    await page.getByRole("button", { name: "Who clicked bad art" }).click();
    await page.getByRole("heading", { name: "Who clicked “bad art”" }).waitFor();
    assert.equal(address(), "/publisher.html/site?project=bad-art");
    await page.getByRole("button", { name: "Who clicked github.com/kualta/site" }).click();
    await page.getByRole("heading", { name: "Who clicked github.com/kualta/site" }).waitFor();
    assert.equal(address(), "/publisher.html/site?outbound=https%3A%2F%2Fgithub.com%2Fkualta%2Fsite");
    await page.getByRole("button", { name: /@someone\.bsky\.social/ }).waitFor();
    assert.ok(await fits(), "the outbound filter scrolls the page sideways");
    await page.getByRole("button", { name: "Who came from instagram.com" }).click();
    await page.getByRole("heading", { name: "Who came from instagram.com" }).waitFor();
    assert.equal(await who.count(), 1);
    await page.getByRole("button", { name: "Who visited from Japan" }).click();
    await page.getByRole("heading", { name: "Who visited from Japan" }).waitFor();
    await page.getByRole("button", { name: /Tokyo, Japan/ }).waitFor();
    // the chosen one again lets go of it
    await page.getByRole("button", { name: "Who visited from Japan" }).click();
    await page.getByRole("heading", { name: "Who visited" }).waitFor();

    // A visitor opens to their pages and what they watched; Back closes them.
    const row = page.getByRole("button", { name: /@someone\.bsky\.social/ });
    await row.click();
    assert.equal(address(), `/publisher.html/site?visitor=${PERSON}`);
    assert.equal(await row.getAttribute("aria-expanded"), "true");
    const timeline = page.getByRole("list", { name: "Pages, videos, music and clicks, latest first" });
    await timeline.getByText("Saw 1:58 of 3:10 (62%), 2m 40s played with replays").waitFor();
    await timeline.getByRole("link", { name: "/stories" }).waitFor();
    // a post by its title, how long it was read and whether through; the music and the project clicked on the way
    await timeline.getByRole("link", { name: "Fair play" }).waitFor();
    await timeline.getByText("3m 12s reading · 96% through · read it").waitFor();
    await timeline.getByText("Listened 2m 10s").waitFor();
    await timeline.getByText("Clicked project “bad art” 2 times").waitFor();
    await timeline.getByText("Clicked github.com/kualta/site").waitFor();
    await page
      .getByText("4 pages · 1 post read · 2 videos · 3m 34s watched · 5m 12s listened · 2 project clicks · 1 outbound click")
      .first()
      .waitFor();
    await page.getByText("Safari on iPhone").first().waitFor();
    assert.ok(await fits(), "an open visitor scrolls the page sideways");
    if (shots) await page.screenshot({ path: path.join(shots, `site-visitor-${name}.png`), fullPage: true });
    await page.reload();
    await timeline.getByText("Saw 1:58 of 3:10 (62%), 2m 40s played with replays").waitFor();
    await page.goBack();
    await page.waitForFunction(() => location.search === "");
    await page.getByRole("button", { name: /@someone\.bsky\.social/, expanded: false }).waitFor();

    assert.deepEqual(errors, []);
    await context.close();
  }
}
