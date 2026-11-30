import assert from "node:assert/strict";
import path from "node:path";

// The ids scripts/browser-fixtures/site.mjs answers with.
const PERSON = "visitor-site-0001";
const VIDEO_TITLE = "Grading log footage on a laptop";

/**
 * The Site tab against the mocked stats (scripts/browser-fixtures/site.mjs): people by default with the bots and unsure
 * visitors said to be left out, each kind of traffic on its own and all of them stacked with a key, the period by the
 * hour for today, the visitors list narrowed by a page, a video, a source or a country, and a visitor opening to their
 * pages and what they watched. Everything it shows is in its address, and the page never scrolls sideways.
 */
export async function checkSite(browser, { composer, shots }) {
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
    assert.equal(await page.getByRole("button", { name: "Site", exact: true }).getAttribute("aria-pressed"), "true");
    const traffic = page.getByRole("group", { name: "Traffic" });
    assert.equal(await traffic.getByRole("button", { name: "People" }).getAttribute("aria-pressed"), "true");
    const overview = page.getByRole("region", { name: "Visitors" });
    await overview.getByText(/people in the last 30 days · [\d,]+ unsure and [\d,]+ bots left out/).waitFor();
    await overview.locator(".recharts-bar-rectangle").first().waitFor();
    // one kind of traffic needs no key
    assert.equal(await overview.getByRole("list", { name: "Key" }).count(), 0);
    for (const fact of ["Page views", "Videos played", "Watched by", "Watch time"])
      await overview.getByText(fact).waitFor();
    await page.getByRole("button", { name: `Who watched ${VIDEO_TITLE}` }).waitFor();
    assert.ok(await fits(), "the Site tab scrolls sideways");
    if (shots) await page.screenshot({ path: path.join(shots, `site-tab-${name}.png`), fullPage: true });

    // Bots on their own, each with why it is one.
    await traffic.getByRole("button", { name: "Bots" }).click();
    await overview.getByText(/bots in the last 30 days · [\d,]+ people and [\d,]+ unsure left out/).waitFor();
    assert.equal(address(), "/publisher.html/site?traffic=bots");
    await page.getByText("Bot · Google").waitFor();
    await page.getByText("Bot · Cloud network, never interacted").waitFor();
    await page.getByText("No videos played in the last 30 days.").waitFor();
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
    const timeline = page.getByRole("list", { name: "Pages and videos, latest first" });
    await timeline.getByText("Saw 1:58 of 3:10 (62%), 2m 40s played with replays").waitFor();
    await timeline.getByRole("link", { name: "/stories" }).waitFor();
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
