import { expect, test } from "bun:test";
import { deletePublication } from "./delete.mjs";

const post = { id: "fixture", media: [] };
/** A page whose `privacy` control reads `shows` in turn, once per look, and that records what was clicked. */
function privacyPage(shows, { texts = () => false, listed = true } = {}) {
  const clicks = [];
  const visited = [];
  const control = (name) => {
    const locator = {
      first: () => locator,
      locator: (selector) => control(selector),
      getByRole: (_, options) => control(String(options?.name ?? "")),
      getByText: (text) => control(text),
      count: async () => (listed ? 1 : 0),
      evaluateAll: async () => "rows",
      hover: async () => {},
      waitFor: async () => {},
      innerText: async () => shows.shift(),
      click: async () => clicks.push(name),
    };
    return locator;
  };
  const page = {
    setDefaultTimeout() {},
    goto: async (url) => visited.push(url),
    locator: control,
    getByRole: (role) => control(role),
    getByText: (text) => ({
      first: () => ({
        waitFor: async () => {
          if (!texts(text)) throw new Error("not shown");
        },
      }),
    }),
    mouse: { wheel: async () => {} },
    waitForTimeout: async () => {},
    waitForResponse: async (matches) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      const reply = (path) => ({ url: () => `https://studio.youtube.com/youtubei/v1/${path}?alt=json` });
      expect(matches(reply("creator/get_creator_videos"))).toBe(false);
      expect(matches(reply("video_manager/metadata_update"))).toBe(true);
      visited.push("saved");
    },
  };
  return { page, clicks, visited };
}
const takeDown = (page, platform, url) =>
  deletePublication(
    { hide: 1, post, target: { platform, state: "succeeded", url } },
    { stateDir: "/unused", open: async () => ({ pages: () => [page], close: async () => {} }) },
  );
const short = "https://www.youtube.com/shorts/abcdefghijk";
const tiktok = "https://www.tiktok.com/@kualtq/video/7705126793669397767";

test("a YouTube video is made private, not deleted, and Studio is read again to confirm it", async () => {
  const { page, clicks, visited } = privacyPage(["Public", "Private"]);
  expect(await takeDown(page, "youtube", short)).toEqual({ state: "deleted", hidden: true, message: "Made private" });
  // Read again only once Studio has saved: leaving sooner drops the change.
  const studio = "https://studio.youtube.com/video/abcdefghijk/edit";
  expect(visited).toEqual([studio, "saved", studio]);
  expect(clicks).toContain("#private-radio-button");
  expect(clicks).not.toContain('[test-id="VIDEO_DELETE"]');
});

test("a post already private is left as it is", async () => {
  const { page, clicks } = privacyPage(["Private"]);
  expect((await takeDown(page, "tiktok", tiktok)).hidden).toBe(true);
  expect(clicks).toEqual([]);
});

test("a post still public afterwards has failed, and is never deleted instead", async () => {
  const { page, clicks } = privacyPage(["Public", "Public"]);
  const result = await takeDown(page, "tiktok", tiktok);
  expect(result.state).toBe("failed");
  expect(result.message).toContain("wasn't deleted");
  expect(clicks).toEqual(['[data-tt="components_PrivacyCell_TUXButton"]', "Private"]);
});

test("a TikTok post missing from Studio is gone only if its own page says so", async () => {
  const run = async (texts) =>
    takeDown(privacyPage([], { texts, listed: false }).page, "tiktok", tiktok).then(({ state, hidden }) => [
      state,
      hidden,
    ]);
  expect(await run((text) => text.test("Video currently unavailable"))).toEqual(["deleted", undefined]);
  expect(await run(() => false)).toEqual(["failed", undefined]);
});

test("where there is no private setting, taking down deletes", async () => {
  const removed = [];
  const lens = async (id) => {
    removed.push(id);
    return { state: "deleted", message: "Deleted" };
  };
  const target = { platform: "lens", state: "succeeded", url: "https://hey.xyz/posts/abc123" };
  const result = await deletePublication({ hide: 1, post, target }, { stateDir: "/unused", lens });
  expect(result).toEqual({ state: "deleted", message: "Deleted" });
  expect(removed).toEqual(["abc123"]);
});
