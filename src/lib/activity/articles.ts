import type { ActivitySource } from "./types";

/** What the feed needs to list one of the site's articles, read from its frontmatter. */
export interface Article {
  slug: string;
  title: string;
  description: string;
  publishedTime: string;
  /** how long it takes to read */
  minutes: number;
  cover?: string;
}

/** The feed's columns from left to right; an article is one more step to the right of the last. */
export const FEED_COLUMNS = ["code", "all", "articles"] as const;
export type FeedColumn = (typeof FEED_COLUMNS)[number];

/** Code and articles are columns of their own; the posts are the middle one with everything else taken out. */
export const FEED_FILTERS = ["code", "posts", "articles"] as const;
/** "all" is the feed with no filter on */
export type FeedFilter = (typeof FEED_FILTERS)[number] | "all";

export function readFeedFilter(value: string | null | undefined): FeedFilter {
  return FEED_FILTERS.find((filter) => filter === value) ?? "all";
}

export function readFeedColumn(value: string | null | undefined): FeedColumn {
  return FEED_COLUMNS.find((column) => column === value) ?? "all";
}

const COLUMN_PATHS: Record<FeedColumn, string> = { code: "/code", all: "/feed", articles: "/posts" };

export function columnPath(column: FeedColumn): string {
  return COLUMN_PATHS[column];
}

export function columnAt(path: string): FeedColumn | undefined {
  return FEED_COLUMNS.find((column) => COLUMN_PATHS[column] === path);
}

/** The provider a filter narrows the feed to; articles come from the site itself. */
export function filterSource(filter: FeedFilter): ActivitySource | undefined {
  if (filter === "posts") return "bluesky";
  if (filter === "code") return "github";
  return undefined;
}

/**
 * The articles belonging to one page of the feed: older than the page before it, and no older than its own last event.
 * Pages meet exactly at that event, so an article is never listed twice or lost between two.
 */
export function articlesBetween(
  articles: readonly Article[],
  before: string | null | undefined,
  until: string | null | undefined,
): Article[] {
  const newest = before ? Date.parse(before) : Number.POSITIVE_INFINITY;
  const oldest = until ? Date.parse(until) : Number.NEGATIVE_INFINITY;
  return articles.filter((article) => {
    const at = Date.parse(article.publishedTime);
    return at < newest && at >= oldest;
  });
}
