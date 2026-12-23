/// <reference types="astro/client" />

declare namespace Cloudflare {
  interface Env {
    PUBLISHER_OWNER_DID?: string;
    /** Development only: the directory of a local AT Protocol network to sign in against. */
    PUBLISHER_PLC_URL?: string;
    PUBLISHER_MEDIA?: import("@/lib/publisher/server").MediaBucket;
    ARCHIVE?: import("@/lib/publisher/archive").ArchiveBucket;
    ACTIVITY_CACHE?: import("@/lib/activity").ActivityCacheStore;
    ACTIVITY_STORE?: import("@/lib/activity/durable").ActivityDurableNamespace;
    ACTIVITY_STORE_MODE?: string;
    LIVE_VISITORS?: import("@/lib/visitors/durable").VisitorNamespace;
    SITE_STATS?: import("@/lib/stats/durable").StatsNamespace;
    GITHUB_ACTIVITY_TOKEN?: string;
    PLUNK_SECRET_KEY?: string;
    NEWSLETTER_DB?: import("@/lib/newsletter/types").NewsletterDB;
    NEWSLETTER_TOKEN_SECRET?: string;
    NEWSLETTER_ADMIN_SECRET?: string;
    NEWSLETTER_WEBHOOK_SECRET?: string;
    NEWSLETTER_DISCORD_WEBHOOK_URL?: string;
    NEWSLETTER_ORIGIN?: string;
    PARAGRAPH_API_KEY?: string;
    PARAGRAPH_PUBLICATION_SLUG?: string;
    ANTHROPIC_API_KEY?: string;
    ANTHROPIC_MODEL?: string;
  }
}

declare module "cloudflare:workers" {
  export const env: Cloudflare.Env;
  export function waitUntil(work: Promise<unknown>): void;
}

// the adapter puts the Worker's ExecutionContext on locals, which is what lets
// a page hand work to `waitUntil` and answer before that work finishes
type CloudflareRuntime = import("@astrojs/cloudflare").Runtime;

declare namespace App {
  // biome-ignore lint/suspicious/noEmptyInterface: declaration merging needs an interface, not an alias
  interface Locals extends CloudflareRuntime {}
}

interface ImportMetaEnv {
  readonly PARAGRAPH_API_KEY?: string;
  readonly PARAGRAPH_PUBLICATION_SLUG?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** The published articles' frontmatter, newest first, read by astro.config.mjs. */
declare module "virtual:articles" {
  const articles: import("@/lib/activity/articles").Article[];
  export default articles;
}

/** The avatar, name and bio on Bluesky, read once per build by astro.config.mjs. */
declare module "virtual:bluesky-profile" {
  const profile: { avatar?: string; displayName?: string; description?: string };
  export default profile;
}

declare module "ffprobe-static" {
  const binary: { path: string };
  export default binary;
}
