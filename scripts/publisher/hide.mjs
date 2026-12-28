import { gone } from "./gone.mjs";
import { rejected } from "./protocol.mjs";
import { creatorOrigin, findNote } from "./rednote.mjs";
import { studioRow } from "./tiktok.mjs";

/**
 * Each sets one post private on its own platform. `hide` makes the change and `hidden` reads it back from a fresh page:
 * what the platform shows afterwards is the receipt, so nothing rests on how it words a reply. `hidden` is null when the
 * platform no longer has the post.
 */
const adapters = {
  youtube: {
    async hidden(page, { url }) {
      await page.goto(url);
      const visibility = page.locator("ytcp-video-metadata-visibility #visibility-text");
      return (await visibility.innerText({ timeout: 20_000 })).trim() === "Private";
    },
    async hide(page) {
      await page.locator("ytcp-video-metadata-visibility #select-button").click();
      await page.locator("#private-radio-button").click();
      await page.locator("ytcp-video-visibility-edit-popup #save-button").click();
      // Save turns off at once but takes some eight seconds, and leaving the page before its reply drops the change.
      const saved = page.waitForResponse(
        (response) => /\/video_manager\/metadata_update$/.test(new URL(response.url()).pathname),
        { timeout: 45_000 },
      );
      saved.catch(() => {});
      await page.locator("ytcp-button#save").click();
      await saved;
    },
  },
  tiktok: {
    async hidden(page, { id, url }) {
      let row;
      try {
        row = await studioRow(page, id);
      } catch (error) {
        // A post missing from the list is gone only if its own page says so.
        await page.goto(url);
        if (await gone(page, "tiktok")) return null;
        throw error;
      }
      return (await row.locator('[data-tt="components_PrivacyCell_TUXButton"]').innerText()).trim() === "Private";
    },
    async hide(page, { id }) {
      const row = await studioRow(page, id);
      await row.locator('[data-tt="components_PrivacyCell_TUXButton"]').click();
      await page.getByRole("dialog").getByText("Private", { exact: true }).click();
      await page.waitForTimeout(3000);
    },
  },
  xiaohongshu: {
    async hidden(page, { id, url }) {
      const { card, note } = await findNote(page, creatorOrigin(url), id);
      if (!card) return null;
      // 0 is public; the note manager's list gives each note's setting.
      return note?.permission_code === 1;
    },
    async hide(page, { id }) {
      const card = page.locator(`div.note-card[data-impression*="${id}"]`).first();
      await card.hover();
      // 权限设置, the first of the card's buttons, has no name of its own.
      await card.locator(".note-card__action-btn").first().click();
      const dialog = page.locator(".permission-modal");
      await dialog.locator(".perm-select-wrapper").click();
      await page.locator(".custom-option").getByText("仅自己可见", { exact: true }).click();
      await dialog.locator(".btn-confirm").click();
      await dialog.waitFor({ state: "hidden" });
    },
  },
};

/** Whether the platform can make this post private. A post on YouTube's Posts tab is public or gone. */
export function canHide(platform, destination) {
  return Object.hasOwn(adapters, platform) && !destination.post;
}

/** Makes a post private. Every failure can be tried again: a post already private is left as it is. */
export async function hidePublication(page, platform, destination) {
  const { hide, hidden } = adapters[platform];
  try {
    const before = await hidden(page, destination);
    if (before === null) return { state: "deleted", message: "Already removed from the platform" };
    if (before) return { state: "deleted", hidden: true, message: "Already private" };
    await hide(page, destination);
    if (await hidden(page, destination)) return { state: "deleted", hidden: true, message: "Made private" };
  } catch (error) {
    console.error(`${platform} could not be made private: ${error.message.split("\n")[0]}`);
  }
  throw rejected("Could not make it private, and it wasn't deleted. Check the post, then retry.");
}
