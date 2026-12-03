import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import ffmpeg from "ffmpeg-static";
import {
  archiveDays,
  CAMERA_KELVIN,
  GRADE,
  lookCube,
  MAC_GRADE,
  MAC_KELVIN,
  macAnswer,
  ON_MAC,
  OPENED,
  shownDay,
} from "./browser-fixtures/archive.mjs";
import { composeLut, normalizeGrade, parseCube, sampleTetra } from "./grade/color.mjs";

const svg = (width, height) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#8a8f99"/></svg>`;
const near = (got, want, by, what) =>
  assert.ok(
    got.every((value, i) => Math.abs(value - want[i]) <= by),
    `${what}: ${got.join(",")}, wanted ${want.map(Math.round).join(",")} within ${by}`,
  );
const CLIP = "DJI_20261108122204_0086_D";

/**
 * A clip's player, opened from the Footage tab's grid against the mocked API (scripts/browser-fixtures/archive.mjs): a
 * clip's card opens it, its address keeping it open, and Escape and Back give the card the focus again. One in the cloud
 * alone is found in its shoot day's listing and plays as it opens where the browser plays HEVC; its transcript, beside
 * it and as captions; the looks, checked on the WebGL canvas against stand-in LUTs whose colours are known; Bring to
 * Mac; and the Archive tab's old address. One on the Mac plays from the grade app there (stood in for), graded by the
 * Mac's own grade; away from the Mac it says where it is. Playwright's Chromium has no HEVC, so it first says so, and
 * then, told it has, plays a WebM in the original's place.
 */
export async function checkPlayer(browser, { composer, dir, shots }) {
  const file = path.join(dir, "archive-original.webm");
  const source = "color=c=0x406080:s=320x180:r=10:d=4";
  execFileSync(ffmpeg, ["-y", "-f", "lavfi", "-i", source, "-c:v", "libvpx", "-b:v", "2M", file], { stdio: "ignore" });
  const original = readFileSync(file);
  const opened = archiveDays["2026-11-08"].find((clip) => clip.file === OPENED);

  for (const [width, name] of [
    [1280, "desktop"],
    [390, "mobile"],
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/publisher/footage/thumbs/**", (route) =>
      route.fulfill({ contentType: "image/svg+xml", body: svg(64, 36) }),
    );
    await page.route("https://i.ytimg.com/**", (route) =>
      route.fulfill({ contentType: "image/svg+xml", body: svg(320, 180) }),
    );
    // The original, read only where the browser can play it.
    const reads = [];
    await page.route(`**/api/publisher/archive/files/${opened.sha256}/**`, (route) => {
      reads.push(route.request().headers().range ?? "whole");
      return route.fulfill({ contentType: "video/webm", body: original });
    });
    // The grade app: its page for the Grade tab, and the clips it has for the player, each asking noted, while it answers.
    const mac = { reachable: true, asked: [] };
    await page.route("http://127.0.0.1:4777/**", async (route) => {
      const asked = new URL(route.request().url()).pathname;
      if (!asked.startsWith("/footage/"))
        return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Grade</title>" });
      const method = route.request().method();
      mac.asked.push({ path: asked, method, origin: await route.request().headerValue("origin") });
      if (!mac.reachable) return route.abort("connectionrefused");
      return macAnswer(route, { mimeType: "video/webm", buffer: original });
    });
    const theme = width > 700 ? "dark" : "light";
    await page.goto(`${composer}/footage?theme=${theme}`);
    // The tab bar has no Archive tab: its clips play here.
    const tabs = page.getByRole("navigation", { name: "Publisher sections" });
    await tabs.getByRole("tab", { name: "Footage", selected: true }).waitFor();
    assert.equal(await tabs.getByRole("button", { name: "Archive" }).count(), 0);
    const ledger = page.getByRole("region", { name: "Footage ledger" });
    const card = (clip) => ledger.locator(`.publisher-ledger-card:is([data-clip$="_${clip}_D"], [data-clip="${clip}"])`);
    const player = page.getByRole("dialog", { name: /^Clip 0086/ });
    const clipOf = (clip) => page.getByRole("dialog", { name: new RegExp(`^Clip ${clip}`) });

    // Every clip is a card, a button that opens it. One with an original anywhere, in the cloud, on the camera or on the
    // Mac, plays, and says so under a pointer with its play mark; one with no copy left opens to what's known of it.
    for (const clip of ["0086", "0258", "0402", "0399", "IMG_4857"]) {
      await card(clip).waitFor();
      assert.equal(await card(clip).getAttribute("aria-label"), `Play clip ${clip}`);
      assert.equal(await card(clip).evaluate((el) => getComputedStyle(el).cursor), "pointer");
    }
    assert.equal(await card("0001").getAttribute("aria-label"), "Clip 0001: no copy left");
    assert.equal(await card("0001").locator(".play").count(), 0);
    const mark = card("0086").locator(".play");
    assert.equal(await mark.evaluate((el) => getComputedStyle(el).opacity), "0");
    await card("0086").hover();
    await page.waitForFunction(
      () => getComputedStyle(document.querySelector(".publisher-ledger-card:hover .play")).opacity === "1",
    );
    if (shots) await page.screenshot({ path: path.join(shots, `footage-thumb-hover-${name}.png`) });
    await page.mouse.move(0, 0);

    // Open in Finder, beside Open in Grade in a clip's player, for a clip whose original is on the Mac or the camera:
    // the grade app there shows it in Finder, asked by the composer's origin. One in the cloud alone, or nowhere, has it
    // greyed, saying why.
    const finder = (clip) => clipOf(clip).getByRole("button", { name: "Open in Finder" });
    for (const [clip, can] of [
      ["0402", true],
      ["0399", true],
      ["0258", true],
      ["0086", false],
      ["0001", false],
    ]) {
      await card(clip).click();
      assert.equal(await finder(clip).isEnabled(), can, `Open in Finder for ${clip}`);
      const title = await finder(clip).getAttribute("title");
      assert.equal(title, can ? null : "Its original isn't on the camera or the Mac");
      await page.keyboard.press("Escape");
      await clipOf(clip).waitFor({ state: "detached" });
    }
    const origin = new URL(composer).origin;
    const revealed = async (stem) => {
      const asked = () =>
        mac.asked.some((r) => r.path === `/footage/${stem}/reveal` && r.method === "POST" && r.origin === origin);
      for (const end = Date.now() + 5000; !asked(); await page.waitForTimeout(50))
        assert.ok(Date.now() < end, `Open in Finder asks the grade app for ${stem}`);
    };
    await card("0399").click();
    await finder("0399").click();
    await revealed(ON_MAC);
    assert.equal(await clipOf("0399").locator(".publisher-finder-note").count(), 0);
    await page.keyboard.press("Escape");
    // A clip the Mac doesn't have: it says so under the button, over what's there, for a moment.
    await card("0402").click();
    await finder("0402").click();
    await clipOf("0402").getByRole("status").filter({ hasText: "Not on the Mac or the camera" }).waitFor();
    await clipOf("0402").getByRole("status").waitFor({ state: "detached", timeout: 6000 });
    await page.keyboard.press("Escape");
    await clipOf("0402").waitFor({ state: "detached" });
    mac.asked.length = 0;

    // From its card, the clip opens. This browser can't play HEVC: it says so, offers to try, and reads nothing.
    await card("0086").click();
    await page.waitForURL(new RegExp(`/footage\\?clip=${CLIP}$`));
    await player.getByText("This browser can't play HEVC, which the camera records.", { exact: false }).waitFor();
    assert.equal(await player.locator("h2 small").textContent(), `${shownDay("2026-11-08", "Sun 8 Nov")}, 12:22:04`);
    const facts = await player
      .locator(".publisher-archive-details:not(.publisher-archive-places) > div")
      .evaluateAll((all) => all.map((fact) => fact.textContent));
    assert.deepEqual(facts, [
      "FileDJI_20261108122204_0086_D.mp4",
      "Size2.86 GB",
      "Length0:30",
      "ProfileD-Log2",
      "GradeUmbra",
      "Films013 · maybe-later",
    ]);
    await player.getByRole("button", { name: "Try anyway" }).waitFor();
    // In the cloud alone, there's nothing on the Mac to show in Finder.
    assert.equal(await player.getByRole("button", { name: "Open in Finder" }).isDisabled(), true);
    const transcript = player.getByRole("complementary", { name: "Transcript" });
    assert.deepEqual(await transcript.getByRole("button").allTextContents(), [
      "0:00Okay, rolling.",
      "0:01This is the market at noon.",
      "0:02Let's walk.",
    ]);
    // A line picked before watching is where watching starts.
    await transcript.getByRole("button", { name: /market at noon/ }).click();
    await player.getByRole("button", { name: "Try anyway from 0:01" }).waitFor();
    const looks = player.getByRole("group", { name: "Look" });
    // A clip opens graded: in its own grade where it has one.
    await looks.getByRole("button", { name: "Its grade", pressed: true }).waitFor();
    await player.getByText("Its grade: Velvia, +0.5 stops, 5000 K, saturation 1.30.").waitFor();
    for (const look of ["Log", "Default look"])
      assert.equal(await looks.getByRole("button", { name: look }).isEnabled(), true);
    assert.deepEqual(reads, []);
    await page.keyboard.press("Escape");
    await page.waitForURL(/\/footage$/);
    await player.waitFor({ state: "detached" });
    // Its card has the focus again.
    const focused = () => page.evaluate(() => document.activeElement?.dataset.clip ?? null);
    assert.equal(await focused(), CLIP);

    // From its card, and Back closes it, giving the card the focus.
    await card("0086").click();
    await page.waitForURL(new RegExp(`/footage\\?clip=${CLIP}$`));
    await player.waitFor();
    await page.goBack();
    await page.waitForURL(/\/footage$/);
    await player.waitFor({ state: "detached" });
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(await focused(), CLIP);

    // A clip in the cloud alone that its day's listing doesn't have says so, with nothing to try.
    const listing = (day, answer) =>
      page.evaluate(
        ([day, answer]) => {
          window.publisherAnswer = async (input, init, respond) => {
            const asked = new URL(String(input), location.href).pathname;
            if (!answer || asked !== `/api/publisher/archive/days/${day}`) return respond(input, init);
            return Response.json(answer, { status: answer.error ? 503 : 200 });
          };
        },
        [day, answer],
      );
    await listing("2026-11-08", { day: "2026-11-08", at: null, clips: [] });
    await card("0086").click();
    await player.getByText("It isn't in the cloud.").waitFor();
    assert.equal(await player.locator(".publisher-archive-overlay button").count(), 0);
    await player.getByRole("button", { name: "Close" }).click();
    await player.waitFor({ state: "detached" });

    // One on the camera too is asked of the grade app first, which hasn't it with the camera unplugged: the cloud's
    // copy plays. Where neither has it, the camera is the place to look; a listing that can't be read, until it can.
    const other = page.getByRole("dialog", { name: /^Clip 0258/ });
    await listing("2026-11-11", { day: "2026-11-11", at: null, clips: [] });
    await card("0258").click();
    await other.getByText("It's on the camera, which isn't plugged in.").waitFor();
    await other.getByRole("button", { name: "Close" }).click();
    await other.waitFor({ state: "detached" });
    await listing("2026-11-11", { error: "The archive is unavailable" });
    await card("0258").click();
    await other.getByText("Couldn't read it from the archive.").waitFor();
    await listing("2026-11-11", null);
    await other.getByRole("button", { name: "Try again" }).click();
    await other.getByText("This browser can't play HEVC", { exact: false }).waitFor();
    await other.getByText("or bring it to the Mac.", { exact: false }).waitFor();
    await other.getByText("No transcript is filed for it.").waitFor();
    await other.getByRole("button", { name: "Open in Grade" }).waitFor();
    assert.deepEqual(
      mac.asked.map(({ path }) => path),
      Array(3).fill("/footage/DJI_20261111161230_0258_D"),
    );
    await page.keyboard.press("Escape");
    await other.waitFor({ state: "detached" });

    // Where HEVC plays: opened from its address, it plays with nothing to press, graded on the GPU.
    await page.addInitScript(() => {
      const can = HTMLMediaElement.prototype.canPlayType;
      HTMLMediaElement.prototype.canPlayType = function (type) {
        return /hvc1|hev1/.test(type) ? "probably" : can.call(this, type);
      };
    });
    await page.goto(`${composer}/footage?clip=${CLIP}&theme=${theme}`);
    const pause = player.getByRole("button", { name: "Pause" });
    await pause.waitFor();
    await page.waitForFunction(() => document.querySelector(".publisher-archive-stage video").currentTime > 0.3);
    await pause.click();
    assert.ok(reads.length > 0);
    const pixel = () =>
      page.evaluate(() => {
        const gl = document.querySelector(".publisher-archive-stage canvas");
        const copy = document.createElement("canvas");
        copy.width = gl.width;
        copy.height = gl.height;
        const draw = copy.getContext("2d");
        draw.drawImage(gl, 0, 0);
        return [...draw.getImageData(gl.width >> 1, gl.height >> 1, 1, 1).data.slice(0, 3)];
      });
    await looks.getByRole("button", { name: "Log" }).click();
    await player.getByText("As shot, in D-Log2: flat until it's graded.").waitFor();
    const input = await pixel();
    near(input, [0x40, 0x60, 0x80], 8, "As shot");

    await looks.getByRole("button", { name: "Default look" }).click();
    await player.getByText("D-Log2 through Colorful, live on this browser's GPU.").waitFor();
    // The stand-in default look is the negative.
    near(
      await pixel(),
      input.map((v) => 255 - v),
      2,
      "Default look",
    );

    await looks.getByRole("button", { name: "Its grade" }).click();
    await player.getByText("Its grade: Velvia, +0.5 stops, 5000 K, saturation 1.30.").waitFor();
    // Composed as the grade app composes it, from the camera's white balance in its export record.
    const velvia = parseCube(lookCube("fujifilm-velvia"));
    const graded = { size: 33, min: [0, 0, 0], max: [1, 1, 1] };
    graded.data = composeLut({
      profile: "dlog2",
      grade: normalizeGrade(GRADE),
      shotK: CAMERA_KELVIN,
      base: velvia,
      size: 33,
    });
    const want = sampleTetra(graded, ...input.map((v) => v / 255)).map((v) => v * 255);
    near(await pixel(), want, 4, "Its grade");
    // Chosen once, the look stays chosen for the next clip.
    assert.equal(await page.evaluate(() => localStorage.getItem("publisher.archiveLook")), "grade");

    // The transcript seeks, and the line said shows over the picture.
    await transcript.getByRole("button", { name: /Let's walk/ }).click();
    await transcript.locator('button[aria-current="true"]').filter({ hasText: "Let's walk." }).waitFor();
    await player.locator(".publisher-archive-caption").filter({ hasText: "Let's walk." }).waitFor();
    const at = await page.evaluate(() => document.querySelector(".publisher-archive-stage video").currentTime);
    assert.ok(at >= 2.4, `seeked to ${at}`);
    if (shots) await page.screenshot({ path: path.join(shots, `footage-player-${name}.png`) });

    // Bring to Mac: the Grade tab's cloud list, on this clip. It says what it does, with no tooltip to say it again.
    const bring = player.getByRole("button", { name: "Bring to Mac" });
    assert.equal(await bring.getAttribute("title"), null);
    await bring.click();
    await page.waitForURL(/\/publisher\.html\/grade/);
    assert.equal(
      await page.locator('iframe[title="Grade app"]').getAttribute("src"),
      `http://127.0.0.1:4777/?theme=${theme}#clip=${OPENED}`,
    );
    // Closing the player stops the read, and the Footage tab it was in doesn't open it again.
    assert.equal(await page.locator(".publisher-archive-stage video").count(), 0);
    await tabs.getByRole("tab", { name: "Footage", exact: true }).click();
    await page.waitForURL(/\/footage$/);
    await card("0086").waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.goBack();
    await page.waitForURL(/\/grade/);
    await page.goBack();
    await page.waitForURL(/\/footage$/);
    await card("0086").waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);

    // The Archive tab's old address opens the Footage tab, on the same clip.
    await page.goto(`${composer}/archive?day=2026-11-08&clip=${CLIP}&theme=${theme}`);
    await page.waitForURL(new RegExp(`/footage\\?clip=${CLIP}&day=2026-11-08$`));
    await pause.waitFor();
    await page.keyboard.press("Escape");
    await page.waitForURL(/\/footage$/);
    await page.goto(`${composer}/archive?day=2026-11-08&theme=${theme}`);
    await page.waitForURL(/\/footage$/);
    await card("0086").waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    // A clip in the cloud alone was never asked of the grade app.
    assert.equal(mac.asked.filter(({ path }) => path.includes(CLIP)).length, 0);

    // A clip on the Mac alone plays from the grade app there, as it opens: the cloud isn't read, and every request
    // names the composer's origin, which the app allows, so the GPU draws it in the Mac's own grade.
    const cloudReads = reads.length;
    mac.asked.length = 0;
    const onMac = page.getByRole("dialog", { name: /^Clip 0399/ });
    await card("0399").click();
    await page.waitForURL(new RegExp(`/footage\\?clip=${ON_MAC}$`));
    await onMac.getByRole("button", { name: "Pause" }).waitFor();
    await page.waitForFunction(() => document.querySelector(".publisher-archive-stage video").currentTime > 0.3);
    await onMac.getByRole("button", { name: "Pause" }).click();
    assert.equal(reads.length, cloudReads);
    const macPaths = new Set(mac.asked.map(({ path }) => path));
    for (const part of ["", "/original", "/transcript.vtt"]) assert.ok(macPaths.has(`/footage/${ON_MAC}${part}`), part);
    assert.ok(mac.asked.every(({ origin }) => origin === new URL(composer).origin));
    assert.equal(await onMac.locator("h2 small").textContent(), `${shownDay("2026-11-20", "Fri 20 Nov")}, 18:30:12`);
    const macTranscript = onMac.getByRole("complementary", { name: "Transcript" });
    assert.equal(await macTranscript.getByRole("button").count(), 3);
    // Graded as it's saved on the Mac, which the backup hasn't yet, with the camera's white balance from its file.
    const macLooks = onMac.getByRole("group", { name: "Look" });
    await macLooks.getByRole("button", { name: "Its grade", pressed: true }).waitFor();
    await onMac.getByText("Its grade: Velvia, -0.3 stops, 5000 K.").waitFor();
    const macGraded = { size: 33, min: [0, 0, 0], max: [1, 1, 1] };
    macGraded.data = composeLut({
      profile: "dlog2",
      grade: normalizeGrade(MAC_GRADE),
      shotK: MAC_KELVIN,
      base: velvia,
      size: 33,
    });
    near(
      await pixel(),
      sampleTetra(macGraded, ...input.map((v) => v / 255)).map((v) => v * 255),
      4,
      "The Mac's grade",
    );
    // It's on the Mac already: Grade opens it there.
    assert.equal(await onMac.getByRole("button", { name: "Bring to Mac" }).count(), 0);
    await onMac.getByRole("button", { name: "Open in Grade" }).waitFor();
    // Open in Finder beside it, in words as Open in Grade is, on a phone too. The grade app shows it in Finder.
    const macFinder = onMac.getByRole("button", { name: "Open in Finder" });
    assert.equal(await macFinder.getByText("Open in Finder").isVisible(), true);
    assert.equal(await macFinder.locator("svg").isVisible(), false);
    assert.equal(await macFinder.getAttribute("title"), null);
    await macFinder.click();
    await revealed(ON_MAC);
    assert.equal(await onMac.locator(".publisher-finder-note").count(), 0);
    if (shots) await page.screenshot({ path: path.join(shots, `footage-player-mac-${name}.png`) });
    await page.keyboard.press("Escape");
    await onMac.waitFor({ state: "detached" });

    // Away from the Mac (a phone), the grade app doesn't answer: it says where the clip is, reads nothing, and plays
    // once the app can be reached.
    mac.reachable = false;
    mac.asked.length = 0;
    await page.goto(`${composer}/footage?clip=${ON_MAC}&theme=${theme}`);
    await onMac
      .getByText("It's on the Mac. Open this page there, and allow local network access if Chrome asks.")
      .waitFor();
    assert.deepEqual(
      mac.asked.map(({ path }) => path),
      [`/footage/${ON_MAC}`],
    );
    assert.equal(reads.length, cloudReads);
    await onMac.getByText("Couldn't read it.").waitFor();
    // Open in Finder says it can't reach the Mac, under the button, and nothing beside the picture moves.
    const side = () =>
      onMac
        .locator(".publisher-archive-side > *, .publisher-archive-actions > *, .publisher-archive-details > div")
        .evaluateAll((all) => all.map((el) => Object.values(el.getBoundingClientRect().toJSON()).map(Math.round)));
    const sideWas = await side();
    await onMac.getByRole("button", { name: "Open in Finder" }).click();
    await onMac.getByRole("status").filter({ hasText: "Can't reach the Mac from here" }).waitFor();
    assert.deepEqual(await side(), sideWas);
    assert.deepEqual(
      mac.asked.map(({ path }) => path),
      [`/footage/${ON_MAC}`, `/footage/${ON_MAC}/reveal`],
    );
    if (shots) await page.screenshot({ path: path.join(shots, `footage-player-away-${name}.png`) });
    mac.reachable = true;
    await onMac.getByRole("button", { name: "Try again" }).click();
    await onMac.getByRole("button", { name: "Pause" }).waitFor();
    await onMac.getByRole("button", { name: "Open in Grade" }).click();
    await page.waitForURL(/\/publisher\.html\/grade/);
    assert.equal(
      await page.locator('iframe[title="Grade app"]').getAttribute("src"),
      `http://127.0.0.1:4777/?theme=${theme}#clip=${ON_MAC}.MP4`,
    );
    assert.equal(reads.length, cloudReads);
    assert.deepEqual(errors, []);
    await context.close();
  }
}
