import { describe, expect, test } from "bun:test";
import { type Article, articlesBetween, readFeedFilter } from "./articles";

const article = (slug: string, publishedTime: string): Article => ({ slug, title: slug, description: "", minutes: 1, publishedTime });
const articles = [
  article("new", "2026-03-01T00:00:00.000Z"),
  article("edge", "2026-02-01T00:00:00.000Z"),
  article("old", "2026-01-01T00:00:00.000Z"),
];
const slugs = (list: Article[]) => list.map(({ slug }) => slug);

describe("articlesBetween", () => {
  test("lists every article once across pages that meet on an article's own time", () => {
    const edge = "2026-02-01T00:00:00.000Z";
    expect(slugs(articlesBetween(articles, null, edge))).toEqual(["new", "edge"]);
    expect(slugs(articlesBetween(articles, edge, "2025-01-01T00:00:00.000Z"))).toEqual(["old"]);
  });

  test("a page with nothing older to stop at takes the rest", () => {
    expect(slugs(articlesBetween(articles, "2026-02-15T00:00:00.000Z", null))).toEqual(["edge", "old"]);
  });
});

test("an unknown filter shows the whole feed", () => {
  expect(readFeedFilter("articles")).toBe("articles");
  expect(readFeedFilter("nonsense")).toBe("all");
  expect(readFeedFilter(null)).toBe("all");
});
