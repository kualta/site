import { defineConfig } from "astro/config";
import { readFileSync, readdirSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import mdx from "@astrojs/mdx";
import react from "@astrojs/react";
import tailwind from "@astrojs/tailwind";
import sitemap from "@astrojs/sitemap";
import cloudflare from "@astrojs/cloudflare";
import { loadBlueskyProfile } from "./scripts/lib/bluesky-profile.mjs";
import { articleCover } from "./scripts/lib/article-covers.mjs";
import { buildImageManifest } from "./scripts/lib/image-manifest.mjs";
import { rehypePostContent } from "./scripts/lib/rehype-post-content.mjs";

const SITE = "https://kualta.dev";
const POSTS_DIR = "./src/content/posts";

/** last edit per post, read from frontmatter so the sitemap needs no network */
function readPostLastmod() {
  const entries = new Map();
  for (const file of readdirSync(POSTS_DIR)) {
    if (!/\.mdx?$/.test(file)) continue;
    const source = readFileSync(`${POSTS_DIR}/${file}`, "utf8");
    const stamp = source.match(/^(?:modifiedTime|publishedTime|date):\s*"?([^"\n]+)"?/m);
    if (stamp) entries.set(file.replace(/\.mdx?$/, ""), new Date(stamp[1]).toISOString());
  }
  return entries;
}

const WORDS_PER_MINUTE = 230;

const postLastmod = readPostLastmod();

/**
 * The feed lists the articles on every request, where loading the content
 * collection would cost each cold Worker all of their rendered bodies.
 */
async function readArticles() {
  const articles = readdirSync(POSTS_DIR)
    .filter((file) => /\.mdx?$/.test(file))
    .map((file) => {
      const [, frontmatter = "", body = ""] =
        readFileSync(`${POSTS_DIR}/${file}`, "utf8").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? [];
      return { slug: file.replace(/\.mdx?$/, ""), data: parseYaml(frontmatter), body };
    })
    .filter(({ data }) => !data.draft)
    .map(async ({ slug, data, body }) => ({
      slug,
      title: data.title,
      description: data.description ?? "",
      publishedTime: new Date(data.publishedTime ?? data.date).toISOString(),
      minutes: Math.max(1, Math.round(body.split(/\s+/).length / WORDS_PER_MINUTE)),
      cover: await articleCover(slug, data.preview),
    }));
  return (await Promise.all(articles)).sort((a, b) => b.publishedTime.localeCompare(a.publishedTime));
}

let profile;

/** What the pages need from outside their own code, read while building rather than on each request. */
const buildData = {
  "virtual:articles": readArticles,
  "virtual:bluesky-profile": () => {
    profile ??= loadBlueskyProfile();
    return profile;
  },
};

// made before anything reads public/, so a new article ships with its cover
await readArticles();

// sizes for every file in public/, so the layout can declare real og:image
// dimensions without reading the disk at request time
buildImageManifest();

export default defineConfig({
  site: SITE,
  output: "static",
  // pairs with html_handling in wrangler.jsonc, which serves /links and
  // redirects /links/ to it
  trailingSlash: "never",
  // The equivalent origin guard lives in middleware, with a signed RFC 8058
  // unsubscribe exception for mail clients that do not send an Origin header.
  security: { checkOrigin: false },
  adapter: cloudflare({ imageService: "compile" }),
  integrations: [
    react(),
    mdx(),
    tailwind({ applyBaseStyles: false }),
    sitemap({
      customPages: [
        "https://pomo.kualta.dev",
        "https://hemi.kualta.dev",
      ],
      // robots.txt disallows /api/, so listing it here only earns a
      // "blocked by robots.txt" report in Search Console
      filter: (page) => !["/api", "/newsletter/", "/auth/", "/publish", "/pipeline", "/history", "/analytics", "/calendar", "/accounts", "/flow/", "/links", "/socials"].some(path => page.startsWith(`${SITE}${path}`)),
      serialize(item) {
        const path = item.url.replace(SITE, "").replace(/\/$/, "") || "/";
        const priorities = {
          "/": 1,
          "/posts": 0.9,
          "/projects": 0.8,
          "/music": 0.8,
          "/join": 0.7,
        };
        if (path in priorities) {
          item.priority = priorities[path];
        } else if (path.startsWith("/posts/tags/")) {
          // listings of posts already reachable from /posts
          item.priority = 0.4;
        } else if (path.startsWith("/posts/")) {
          item.priority = 0.9;
        } else if (path.startsWith("/music/")) {
          item.priority = 0.6;
        }
        const postMatch = path.match(/^\/posts\/([^/]+)$/);
        if (postMatch) {
          const lastmod = postLastmod.get(postMatch[1]);
          if (lastmod) item.lastmod = lastmod;
        }
        return item;
      },
    }),
  ],
  markdown: {
    rehypePlugins: [rehypePostContent({ root: process.cwd() })],
  },
  image: {
    remotePatterns: [
      { protocol: "https", hostname: "picsum.photos" },
    ],
  },
  vite: {
    optimizeDeps: { exclude: ["@ffmpeg/ffmpeg"] },
    plugins: [
      {
        name: "site-build-data",
        resolveId: (id) => (id in buildData ? `\0${id}` : undefined),
        async load(id) {
          const read = id.startsWith("\0") && buildData[id.slice(1)];
          return read ? `export default ${JSON.stringify(await read())}` : undefined;
        },
      },
      {
        // This package ships Astro source. Cloudflare's SSR optimizer would
        // otherwise treat its `.astro` component as plain JavaScript.
        name: "exclude-astro-embed-source-from-optimizer",
        configEnvironment(environmentName) {
          if (!["astro", "ssr", "prerender"].includes(environmentName)) return;
          return {
            optimizeDeps: {
              exclude: ["@astro-community/astro-embed-bluesky"],
              // Prebundle the renderer helper and content schema before workerd
              // loads React, avoiding a second React instance during discovery.
              include: ["picomatch", "astro/zod", "react-icons/ri"],
            },
          };
        },
      },
    ],
    server: {
      headers: {
        "Access-Control-Allow-Origin": "*",
      },
    },
  },
});
