// The Site tab's half of the composer's API: the owner has already signed in by the time a request gets here.

import type { ActivityCacheStore } from "@/lib/activity/types";
import { getVideoLibrary } from "@/lib/videos";
import musicData from "@/data/music.json";
import projectsData from "@/data/projects.json";
import type { Project, Track } from "@/types";
import { projectKey, readSiteQuery, type SiteDashboard, type VisitorDetail } from "./dashboard";
import { OWNER_COOKIE, type StatsNamespace, statsObject } from "./durable";
import { STATS_PATH } from "./hit";

const YEAR_SECONDS = 365 * 86_400;
const ID = /^[A-Za-z0-9-]{8,64}$/;

/**
 * Marks the owner's browser on every kualta.dev host, so the pages they open on the site aren't counted. The cookie
 * only goes with beacons, and anyone who set it by hand would only hide their own visits.
 */
export function ownerCookie(url: URL): string {
  const domain = url.hostname === "kualta.dev" || url.hostname.endsWith(".kualta.dev") ? "; Domain=kualta.dev" : "";
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${OWNER_COOKIE}=1${domain}; Path=${STATS_PATH}; Max-Age=${YEAR_SECONDS}; HttpOnly; SameSite=Lax${secure}`;
}

type Labels = Map<string, { title: string; thumbnail?: string }>;
/** Videos' and stories' titles by record key, from the cached library; none when it can't be read. */
async function videoLabels(cache: ActivityCacheStore | undefined, waitUntil: (work: Promise<unknown>) => void) {
  const labels: Labels = new Map();
  try {
    const library = await getVideoLibrary({ cache, waitUntil });
    for (const video of library.videos) labels.set(video.rkey, { title: video.title, thumbnail: video.thumbnail });
    for (const story of library.stories) {
      const day = new Date(story.date).toLocaleDateString("en", { month: "short", day: "numeric" });
      labels.set(story.rkey, {
        title: `Story, ${day}`,
        thumbnail: story.thumbnail ?? (story.kind === "photo" ? story.src : undefined),
      });
    }
  } catch {}
  return labels;
}

/** The music shelf's tracks by slug. */
const tracks = new Map(
  (musicData as Track[]).map((track) => [
    track.slug,
    { title: track.title, artist: track.artist, cover: track.cover ?? undefined },
  ]),
);
/** Projects' full names by the key their clicks are counted under. */
const projects = new Map(
  (projectsData as Project[]).map((project) => [projectKey(project.name), project.full_name || project.name]),
);

/** A post the site has, for its title. */
export interface PostTitle {
  slug: string;
  title: string;
}

export async function siteResponse(
  path: string,
  request: Request,
  {
    stats,
    cache,
    waitUntil,
    posts = async () => [],
  }: {
    stats: StatsNamespace | undefined;
    cache: ActivityCacheStore | undefined;
    waitUntil: (work: Promise<unknown>) => void;
    /** the site's posts; only Astro can list them, so the route passes them in */
    posts?: () => Promise<PostTitle[]>;
  },
): Promise<Response> {
  const headers = new Headers({ "Cache-Control": "no-store" });
  const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  if (!stats) return json({ error: "Site stats aren't set up here" }, 503);
  const url = new URL(request.url);
  const object = statsObject(stats);
  const ask = (route: string, body: unknown) =>
    object.fetch(new Request(`https://stats/${route}`, { method: "POST", body: JSON.stringify(body) }));
  const postTitles = async () => {
    try {
      return new Map((await posts()).map((post) => [`/posts/${post.slug}`, post.title]));
    } catch {
      return new Map<string, string>();
    }
  };

  if (path === "site") {
    const query = readSiteQuery(url.searchParams);
    if (!query) return json({ error: "Invalid query" }, 400);
    const [answer, videos, titles] = await Promise.all([
      ask("dashboard", query),
      videoLabels(cache, waitUntil),
      postTitles(),
    ]);
    if (!answer.ok) return json({ error: "Site stats are unavailable" }, 502);
    const data = (await answer.json()) as SiteDashboard;
    data.posts = data.posts.map((post) => ({ ...post, title: titles.get(post.path) }));
    data.videos = data.videos.map((video) => ({ ...video, ...videos.get(video.video) }));
    data.tracks = data.tracks.map((track) => ({ ...track, ...tracks.get(track.track) }));
    data.projects = data.projects.map((project) => ({ ...project, name: projects.get(project.project) }));
    headers.append("Set-Cookie", ownerCookie(url));
    return json(data);
  }
  if (path === "site/visitor") {
    const id = url.searchParams.get("id") ?? "";
    if (!ID.test(id)) return json({ error: "Invalid visitor" }, 400);
    const [answer, videos, titles] = await Promise.all([
      ask("visitor", { id }),
      videoLabels(cache, waitUntil),
      postTitles(),
    ]);
    if (answer.status === 404) return json({ error: "No such visitor" }, 404);
    if (!answer.ok) return json({ error: "Site stats are unavailable" }, 502);
    const data = (await answer.json()) as VisitorDetail;
    data.views = data.views.map((view) => ({ ...view, title: titles.get(view.path) }));
    data.watches = data.watches.map((watch) => {
      if (watch.kind !== "track") return { ...watch, ...videos.get(watch.video) };
      const track = tracks.get(watch.video);
      return { ...watch, title: track?.title, thumbnail: track?.cover };
    });
    data.clicks = data.clicks.map((click) =>
      click.kind === "project" ? { ...click, name: projects.get(click.target) } : click,
    );
    return json(data);
  }
  return json({ error: "Not found" }, 404);
}
