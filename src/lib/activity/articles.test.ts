import { expect, test } from "bun:test";
import { columnSource, FEED_COLUMNS, readFeedColumn } from "./articles";

test("the feed opens on the posts, with code to the left and articles to the right", () => {
  expect(FEED_COLUMNS).toEqual(["code", "posts", "articles"]);
  expect(readFeedColumn("articles")).toBe("articles");
  expect(readFeedColumn("nonsense")).toBe("posts");
  expect(readFeedColumn(null)).toBe("posts");
});

test("only the articles have no provider to read", () => {
  expect(FEED_COLUMNS.map(columnSource)).toEqual(["github", "bluesky", undefined]);
});
