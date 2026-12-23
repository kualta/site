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
export const FEED_COLUMNS = ["code", "posts", "articles"] as const;
export type FeedColumn = (typeof FEED_COLUMNS)[number];

/** The feed opens on the posts unless something else is asked for. */
export function readFeedColumn(value: string | null | undefined): FeedColumn {
  return FEED_COLUMNS.find((column) => column === value) ?? "posts";
}

/** The provider a column lists; articles come from the site itself. */
export function columnSource(column: FeedColumn): ActivitySource | undefined {
  if (column === "posts") return "bluesky";
  if (column === "code") return "github";
  return undefined;
}
