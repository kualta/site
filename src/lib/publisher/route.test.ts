import { expect, test } from "bun:test";
import { previewSources, storedThumbnail, youtubeThumbnail } from "./preview";
import {
  defaultView,
  kindsOf,
  readMonth,
  readPath,
  readPipelineView,
  readView,
  tabPath,
  writePipelineView,
  writeView,
} from "./route";

test("the path says which tab is open, on the publisher's own host and under /publish", () => {
  expect(readPath("/")).toEqual({ base: "", tab: "compose" });
  expect(readPath("/analytics")).toEqual({ base: "", tab: "analytics" });
  expect(readPath("/publish")).toEqual({ base: "/publish", tab: "compose" });
  expect(readPath("/publish/analytics/")).toEqual({ base: "/publish", tab: "analytics" });
  expect(tabPath("", "compose")).toBe("/");
  expect(tabPath("", "analytics")).toBe("/analytics");
  expect(tabPath("/publish", "compose")).toBe("/publish");
  expect(readPath("/calendar")).toEqual({ base: "", tab: "calendar" });
  expect(readPath("/publish/calendar")).toEqual({ base: "/publish", tab: "calendar" });
  expect(tabPath("", "calendar")).toBe("/calendar");
  expect(tabPath("/publish", "calendar")).toBe("/publish/calendar");
  // The History tab's address opens the Pipeline tab, whose History view it is now.
  expect(readPath("/history")).toEqual({ base: "", tab: "pipeline" });
  expect(readPath("/publish/history")).toEqual({ base: "/publish", tab: "pipeline" });
  expect(readPath("/accounts")).toEqual({ base: "", tab: "accounts" });
  expect(readPath("/pipeline")).toEqual({ base: "", tab: "pipeline" });
  expect(readPath("/publish/pipeline/")).toEqual({ base: "/publish", tab: "pipeline" });
  expect(tabPath("", "pipeline")).toBe("/pipeline");
  expect(tabPath("/publish", "accounts")).toBe("/publish/accounts");
  expect(readPath("/footage")).toEqual({ base: "", tab: "footage" });
  expect(tabPath("", "footage")).toBe("/footage");
  // The Archive tab's address, and the Footage tab's before it, opens the Footage tab.
  expect(readPath("/archive")).toEqual({ base: "", tab: "footage" });
  expect(readPath("/publish/archive")).toEqual({ base: "/publish", tab: "footage" });
  expect(readPath("/grade")).toEqual({ base: "", tab: "grade" });
  expect(tabPath("/publish", "grade")).toBe("/publish/grade");
});
test("the Pipeline tab opens on its board, and on its history from that view's address or History's old one", () => {
  expect(readPipelineView("/pipeline", "")).toBe("board");
  expect(readPipelineView("/pipeline", "?view=nonsense")).toBe("board");
  expect(readPipelineView("/pipeline", writePipelineView("history"))).toBe("history");
  expect(readPipelineView("/publish/pipeline", "?view=history&theme=dark")).toBe("history");
  expect(readPipelineView("/history", "")).toBe("history");
  expect(readPipelineView("/publish/history/", "")).toBe("history");
  expect(writePipelineView("board")).toBe("");
});
test("the calendar's month comes from its address, else this month", () => {
  const now = new Date(2026, 10, 8);
  expect(readMonth("?month=2026-12", now)).toBe("2026-12");
  expect(readMonth("", now)).toBe("2026-11");
  expect(readMonth("?month=2026-13", now)).toBe("2026-11");
  expect(readMonth("?month=26-1", now)).toBe("2026-11");
});
test("a plain view has a plain address, and every choice survives the round trip", () => {
  expect(readView("")).toEqual(defaultView);
  expect(writeView(defaultView)).toBe("");
  const view = {
    types: ["video" as const, "text" as const],
    period: 0,
    daily: true,
    before: "1730000000000:00000000-0000-4000-8000-000000000001",
    post: "00000000-0000-4000-8000-000000000002",
    platform: "tiktok",
    metric: "likes" as const,
  };
  const search = writeView(view);
  expect(search).toBe(
    "?post=00000000-0000-4000-8000-000000000002&platform=tiktok&metric=likes&period=all&chart=daily&type=video,text&before=1730000000000:00000000-0000-4000-8000-000000000001",
  );
  expect(readView(search)).toEqual(view);
});
test("an address with something unknown in it falls back to the default for that part", () => {
  const view = readView("?type=reels&period=12&metric=hearts&chart=pie");
  expect(view).toEqual(defaultView);
  // Kinds keep their own order whatever order they're written in.
  expect(readView("?type=text,video").types).toEqual(["video", "text"]);
  expect(kindsOf(["video", "photo"])).toEqual(["video", "mixed", "photo"]);
});
test("a post's picture comes from its cover, then YouTube, then its first upload", () => {
  const youtube = "https://www.youtube.com/shorts/CJs864wmjB0";
  expect(youtubeThumbnail(youtube)).toBe("https://i.ytimg.com/vi/CJs864wmjB0/hqdefault.jpg");
  expect(youtubeThumbnail("https://youtu.be/CJs864wmjB0")).toBe("https://i.ytimg.com/vi/CJs864wmjB0/hqdefault.jpg");
  expect(youtubeThumbnail("https://www.tiktok.com/@_/video/7702543685921066262")).toBeNull();
  expect(previewSources({ kind: "video", media: ["v"], cover: "c" }, [null, youtube])).toEqual([
    { src: "/api/publisher/media/c", upload: true },
    { src: "https://i.ytimg.com/vi/CJs864wmjB0/hqdefault.jpg" },
    { src: "/api/publisher/media/v#t=0.1", video: true, upload: true },
  ]);
  expect(previewSources({ kind: "photo", media: ["p", "q"] }, [])).toEqual([
    { src: "/api/publisher/media/p", upload: true },
  ]);
  expect(previewSources({ kind: "mixed", media: ["v", "p"], mediaKinds: ["video", "photo"] }, [])).toEqual([
    { src: "/api/publisher/media/v#t=0.1", video: true, upload: true },
  ]);
  // A kept thumbnail comes before everything else.
  const stored = storedThumbnail("job", 5);
  expect(stored).toBe("/api/publisher/thumbnails/job?v=5");
  expect(previewSources({ kind: "photo", media: ["p"] }, [], stored)[0]).toEqual({ src: stored });
  expect(previewSources({ kind: "text", media: [] }, [])).toEqual([]);
});
