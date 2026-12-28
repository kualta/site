import { join } from "node:path";
import { recordKey } from "../lib/atproto-content.mjs";
import { openProfile } from "./browser.mjs";
import { deleteCast } from "./farcaster.mjs";
import { deleteLensPost } from "./lens.mjs";
import { creatorOrigin, findNote } from "./rednote.mjs";
const owner = "did:plc:jhvnnnd3adml7t6anu3ay7ip";

export function deletionDestination(platform, value, post) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port) throw new Error("Invalid publication URL");
  if (["grain", "bluesky"].includes(platform)) {
    const key = recordKey(`publisher:${platform}:${post.id}`);
    const expected =
      platform === "grain"
        ? `https://grain.social/profile/${owner}/gallery/${key}`
        : `https://bsky.app/profile/${owner}/post/${key}`;
    if (url.href !== expected) throw new Error("Publication URL does not match this post");
    return { id: key, url: expected };
  }
  const hosts = {
    twitter: ["x.com", "www.x.com", "twitter.com", "www.twitter.com"],
    instagram: ["www.instagram.com", "instagram.com"],
    youtube: ["youtu.be", "www.youtube.com", "youtube.com"],
    tiktok: ["www.tiktok.com", "tiktok.com"],
    xiaohongshu: ["www.xiaohongshu.com", "xiaohongshu.com", "www.rednote.com", "rednote.com"],
    farcaster: ["farcaster.xyz", "www.farcaster.xyz", "warpcast.com", "www.warpcast.com"],
    lens: ["hey.xyz", "www.hey.xyz"],
  };
  if (!hosts[platform]?.includes(url.hostname)) throw new Error("Unexpected publication host");
  let id;
  if (platform === "twitter") id = url.pathname.match(/^\/[\w]+\/status\/(\d+)\/?$/)?.[1];
  if (platform === "instagram") id = url.pathname.match(/^\/(?:p|reel)\/([\w-]+)\/?$/)?.[1];
  if (platform === "tiktok") id = url.pathname.match(/^\/@[\w.-]+\/(?:video|photo)\/(\d+)\/?$/)?.[1];
  if (platform === "xiaohongshu") id = url.pathname.match(/^\/explore\/([a-f\d]+)\/?$/)?.[1];
  // Publishing links with the full hash; one pasted from the app may have the short one.
  if (platform === "farcaster") id = url.pathname.match(/^\/[~\w.-]+(?:\/conversations)?\/(0x[a-f\d]{8,40})\/?$/)?.[1];
  if (platform === "lens") id = url.pathname.match(/^\/posts\/(\w+)\/?$/)?.[1];
  // A post on the channel's Posts tab, rather than a video.
  const youtubePost = platform === "youtube" && url.hostname !== "youtu.be" && url.pathname.startsWith("/post/");
  if (youtubePost) id = url.pathname.match(/^\/post\/([\w-]+)\/?$/)?.[1];
  else if (platform === "youtube")
    id =
      url.hostname === "youtu.be"
        ? url.pathname.slice(1)
        : url.pathname === "/watch"
          ? url.searchParams.get("v")
          : url.pathname.match(/^\/shorts\/([\w-]+)\/?$/)?.[1];
  if (!id || !/^[\w-]{5,80}$/.test(id)) throw new Error("Cannot identify the published post");
  if (youtubePost) return { id, url: `https://www.youtube.com/post/${id}`, post: true };
  return {
    id,
    url: platform === "youtube" ? `https://studio.youtube.com/video/${id}/edit` : url.origin + url.pathname,
  };
}

export function deletionResponse(platform, responseUrl, method, body, requestBody, id) {
  if (method !== "POST" && method !== "DELETE") return false;
  const url = new URL(responseUrl);
  const host = url.hostname;
  const path = url.pathname;
  const hasId = `${url.search} ${requestBody || ""}`.includes(id);
  if (platform === "twitter")
    return (
      ["x.com", "twitter.com"].includes(host) &&
      /\/DeleteTweet$/.test(path) &&
      hasId &&
      !!body?.data?.delete_tweet &&
      !body.errors?.length
    );
  if (platform === "instagram")
    return (
      ["www.instagram.com", "instagram.com"].includes(host) &&
      /\/(?:web\/create|media)\/\d+\/delete\/$/.test(path) &&
      body?.status === "ok"
    );
  if (platform === "youtube")
    return host === "studio.youtube.com" && /\/video\/delete$/.test(path) && hasId && body?.success === true;
  if (platform === "tiktok")
    return (
      // Studio's request is named its own way; it carries the post's id and TikTok's success code.
      /(^|\.)tiktok\.com$/.test(host) && /delete/i.test(path) && hasId && body?.status_code === 0
    );
  if (platform === "xiaohongshu")
    return (
      /(^|\.)(?:xiaohongshu|rednote)\.com$/.test(host) &&
      /\/note\/delete\/?$/.test(path) &&
      hasId &&
      body?.code === 0 &&
      body?.success !== false
    );
  return false;
}

// What a post's own page says once it no longer exists: the receipt when a reply isn't recognised.
const goneText = {
  twitter: /this page doesn.t exist|this post was deleted|this post is unavailable/i,
  instagram: /this page isn.t available/i,
  tiktok: /(?:video|post) currently unavailable|couldn.t find this (?:video|post)/i,
  youtube:
    /this post (?:isn.t|is not|is no longer) available|this post (?:was|has been) (?:deleted|removed)|this video isn.t available anymore|this video has been removed by the uploader/i,
};
async function gone(page, platform) {
  if (!goneText[platform]) return false;
  try {
    await page
      .getByText(goneText[platform])
      .first()
      .waitFor({ timeout: 8_000 });
    return true;
  } catch {
    return false;
  }
}
/** The post's own page, which says when it's gone. Studio's page for a deleted video only says something went wrong. */
function postPage(platform, { id, url, post }) {
  if (platform === "youtube" && !post) return `https://www.youtube.com/watch?v=${id}`;
  // Instagram turns a /reel/ link into its scrolling Reels feed, which has no owner menu; /p/ opens any post alone.
  if (platform === "instagram") return `https://www.instagram.com/p/${id}/`;
  return url;
}
/** The post's row in TikTok Studio's list, which holds only the rows near the scroll position. */
async function studioRow(page, id) {
  await page.goto("https://www.tiktok.com/tiktokstudio/content");
  const posts = page.locator('a[href*="/video/"], a[href*="/photo/"]');
  await posts.first().waitFor({ timeout: 20_000 });
  await posts.first().hover();
  const link = page.locator(`a[href$="/${id}"]`).first();
  const shown = () => posts.evaluateAll((links) => links.map((a) => a.getAttribute("href")).join());
  // The next page of posts takes a moment to load, so the list has ended only once several scrolls change nothing.
  let before = await shown();
  for (let still = 0; still < 5 && !(await link.count()); ) {
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(700);
    const now = await shown();
    still = now === before ? still + 1 : 0;
    before = now;
  }
  if (!(await link.count())) throw new Error("TikTok Studio doesn't list this post");
  return link.locator('xpath=ancestor::*[.//*[@data-tt="components_ActionCell_Clickable"]][1]');
}
export async function deletePublication(
  deletion,
  { oauth, stateDir, open = openProfile, farcaster = deleteCast, lens = deleteLensPost },
) {
  const { target, post } = deletion;
  let submitted = false;
  let context;
  let confirmed = false;
  const responses = new Set();
  try {
    if (target.state !== "succeeded") throw new Error("Only confirmed publications can be deleted");
    const destination = deletionDestination(target.platform, target.url, post);
    if (["grain", "bluesky"].includes(target.platform)) {
      const { agent } = await oauth.agent();
      if (agent.did !== owner) throw new Error("Use kualta’s AT Protocol account");
      if (target.platform === "bluesky") {
        submitted = true;
        await agent.com.atproto.repo.deleteRecord({
          repo: owner,
          collection: "app.bsky.feed.post",
          rkey: destination.id,
        });
      } else {
        const writes = [
          {
            $type: "com.atproto.repo.applyWrites#delete",
            collection: "social.grain.gallery",
            rkey: destination.id,
          },
        ];
        for (let index = 0; index < post.media.length; index++) {
          const rkey = recordKey(`publisher:grain:${post.id}:${index}`);
          for (const collection of [
            "social.grain.gallery.item",
            "social.grain.photo",
            ...(post.datesTaken?.[index] ? ["social.grain.photo.exif"] : []),
          ])
            writes.push({ $type: "com.atproto.repo.applyWrites#delete", collection, rkey });
        }
        submitted = true;
        await agent.com.atproto.repo.applyWrites({ repo: owner, writes });
      }
      return { state: "deleted", message: "Deleted from the platform" };
    }
    if (target.platform === "farcaster" || target.platform === "lens") {
      submitted = true;
      const remove = target.platform === "farcaster" ? farcaster : lens;
      return await remove(destination.id, { stateDir, publication: post.id });
    }
    if (target.platform === "xiaohongshu") {
      context = await open(join(stateDir, target.platform));
      const page = context.pages()[0] || (await context.newPage());
      page.setDefaultTimeout(15_000);
      const origin = creatorOrigin(destination.url);
      const { card } = await findNote(page, origin, destination.id);
      if (!card) return { state: "deleted", message: "Already removed from the platform" };
      const receipt = page.waitForResponse(
        async (response) => {
          if (!response.ok()) return false;
          try {
            return deletionResponse(
              target.platform,
              response.url(),
              response.request().method(),
              await response.json(),
              response.request().postData(),
              destination.id,
            );
          } catch {
            return false;
          }
        },
        { timeout: 30_000 },
      );
      receipt.catch(() => {});
      await card.hover();
      await card.locator(".note-card__action-btn--del").click();
      submitted = true;
      await page
        .locator('[role="dialog"] button, .d-modal button')
        .filter({ hasText: /^(确定|删除|确认删除|确认)$/ })
        .last()
        .click();
      try {
        await receipt;
      } catch {
        if (!(await findNote(page, origin, destination.id)).card)
          return { state: "deleted", message: "Removed: the note is gone from the creator center" };
        throw new Error("Deletion was not confirmed");
      }
      return { state: "deleted", message: "Platform confirmed deletion" };
    }
    context = await open(join(stateDir, target.platform));
    const page = context.pages()[0] || (await context.newPage());
    page.setDefaultTimeout(15_000);
    const ownPage = postPage(target.platform, destination);
    const alreadyGone = { state: "deleted", message: "Already removed from the platform" };
    // A video is deleted in Studio, which is asked first; its own page is read only if Studio can't open it.
    const inStudio = target.platform === "youtube" && !destination.post;
    await page.goto(inStudio ? destination.url : ownPage);
    if (!inStudio && (await gone(page, target.platform))) return alreadyGone;
    page.on("response", (response) => {
      if (!submitted || !response.ok() || response.request().method() === "GET") return;
      const task = response
        .json()
        .then((body) => {
          if (
            deletionResponse(
              target.platform,
              response.url(),
              response.request().method(),
              body,
              response.request().postData(),
              destination.id,
            )
          )
            confirmed = true;
        })
        .catch(() => {})
        .finally(() => responses.delete(task));
      responses.add(task);
    });
    // Use only the menu on the exact publication, never a feed-wide menu.
    if (target.platform === "twitter") {
      const article = page
        .locator('article[data-testid="tweet"]')
        .filter({ has: page.locator(`a[href$="/status/${destination.id}"]`) });
      await article.getByTestId("caret").click();
      await page.getByRole("menuitem", { name: /^Delete$/ }).click();
    } else if (target.platform === "instagram") {
      await page.getByRole("button", { name: /^More options$/ }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /^Delete$/ })
        .click();
    } else if (target.platform === "youtube" && destination.post) {
      await page
        .locator("ytd-backstage-post-renderer")
        .first()
        .getByRole("button", { name: /^Action menu$/ })
        .click();
      await page
        .getByRole("menuitem", { name: /^Delete$/ })
        .or(page.getByText("Delete", { exact: true }))
        .first()
        .click();
    } else if (target.platform === "youtube") {
      const options = page.getByRole("button", { name: /^Options$/ });
      await options
        .or(page.getByText(/something went wrong/i))
        .first()
        .waitFor();
      if (!(await options.count())) {
        await page.goto(ownPage);
        if (await gone(page, target.platform)) return alreadyGone;
        throw new Error("YouTube Studio did not open this video");
      }
      await options.click();
      await page.locator('[test-id="VIDEO_DELETE"]').click();
      // The box's own wrapper covers it and takes the click.
      await page.getByRole("dialog").locator("#checkbox-container").click();
    } else if (target.platform === "tiktok") {
      // A video's own page has no owner menu: TikTok Studio's post list has one on each post's row.
      const row = await studioRow(page, destination.id);
      await row.locator('[data-tt="components_ActionCell_Clickable"]').click();
      await page.getByRole("dialog").getByText("Delete", { exact: true }).click();
    } else {
      await page.getByRole("button", { name: /^(更多|More)$/ }).click();
      await page.getByText("删除", { exact: true }).click();
    }
    // X asks in an alert dialog; the others use a plain dialog.
    const dialogs = page.getByRole(target.platform === "twitter" ? "alertdialog" : "dialog");
    // Instagram's menu is a dialog with a Delete button too, and can still be closing when the question opens.
    const dialog = target.platform === "instagram" ? dialogs.filter({ hasText: /delete post\?/i }) : dialogs;
    const confirmation = dialog.getByRole("button", {
      name: inStudio ? /^Delete forever$/ : target.platform === "xiaohongshu" ? /^(删除|确认删除)$/ : /^Delete$/,
    });
    await confirmation.waitFor({ state: "visible" });
    const receipt = page.waitForResponse(
      async (response) => {
        if (!submitted || !response.ok()) return false;
        try {
          return deletionResponse(
            target.platform,
            response.url(),
            response.request().method(),
            await response.json(),
            response.request().postData(),
            destination.id,
          );
        } catch {
          return false;
        }
      },
      { timeout: 30_000 },
    );
    receipt.catch(() => {});
    submitted = true;
    await confirmation.click();
    try {
      await receipt;
    } catch {
      await page.goto(ownPage);
      if (await gone(page, target.platform))
        return { state: "deleted", message: "Removed: the post's page no longer exists" };
      throw new Error("Deletion was not confirmed");
    }
    return { state: "deleted", message: "Platform confirmed deletion" };
  } catch (error) {
    // A reply cut off by a navigation never finishes: waiting for it without a limit held up every job after it.
    await Promise.race([Promise.allSettled([...responses]), new Promise((resolve) => setTimeout(resolve, 2000))]);
    if (confirmed) return { state: "deleted", message: "Platform confirmed deletion" };
    if (error.rejected) return { state: "failed", message: error.message };
    return {
      state: submitted ? "uncertain" : "failed",
      message: submitted
        ? "Deletion was not confirmed. Check the post on the platform before retrying."
        : "Could not open the post’s delete controls. Check your account and post URL, then retry.",
    };
  } finally {
    await context?.close().catch(() => {});
  }
}
