import {
  analyticsOverview,
  analyticsPage,
  analyticsSeries,
  claimAnalytics,
  MAX_THUMBNAIL,
  parseKinds,
  readThumbnail,
  requestRefresh,
  saveAnalytics,
  storeThumbnail,
} from "@/lib/publisher/analytics";
import type { APIRoute } from "astro";
import { env, waitUntil } from "cloudflare:workers";
import { publisherSession, publisherSameOrigin } from "@/lib/publisher/auth";
import {
  type ArchiveBucket,
  archivedCheck,
  archivePost,
  archiveResponse,
  archiveUploads,
  withArchive,
} from "@/lib/publisher/archive";
import {
  addDestinations,
  linkPublication,
  unlinkPublication,
  PostError,
  stopTarget,
  retryTarget,
  replaceMedia,
  type MediaReplacement,
  rescheduleTarget,
  MEDIA_EXPIRED,
  editPost,
  type PostEdit,
  markPublished,
  postMedia,
  postUploads,
  targetActive,
  authorizeHelper,
  claimTarget,
  claimConnection,
  OPEN_CONNECTION,
  hashToken,
  validId,
  validatePost,
} from "@/lib/publisher/server";
import {
  checkDraftText,
  deleteDraft,
  listDrafts,
  readDraft,
  saveComposerDraft,
  saveDraft,
} from "@/lib/publisher/drafts";
import { EXPIRY_MARGIN, UPLOAD_LIFETIME, WEEK } from "@/lib/publisher/schedule";
import { type Account, accounts, platforms } from "@/lib/publisher/presets";
import { historyPage, queueDeletion, claimDeletion } from "@/lib/publisher/history";
import { calendarPosts } from "@/lib/publisher/calendar";
import { postRecordPage, postRecordSource } from "@/lib/publisher/post-records";
import {
  createContent,
  deleteContent,
  listContent,
  numbering,
  readContent,
  readNumbered,
  placeJob,
  releaseJob,
  updateContent,
} from "@/lib/publisher/content";
import { footageResponse } from "@/lib/publisher/footage";
import { readSignedOut, saveSignedOut, signedOutOf } from "@/lib/publisher/sessions";
import { archiveTabResponse, type ResponseCache } from "@/lib/publisher/archive-tab";
import { translateForXiaohongshu } from "@/lib/publisher/translate";
import { isTag } from "@/lib/publisher/variants";
import { siteResponse } from "@/lib/stats/api";
export const prerender = false;

/** The site's posts by title, for the Site tab; loaded only when it asks, since the content store is Astro's alone. */
async function postTitles() {
  const { getPosts } = await import("@/lib/posts");
  return (await getPosts()).map((post) => ({ slug: post.id, title: post.data.title }));
}

export const ALL: APIRoute = async ({ request, params }) => {
  const path = params.path || "";
  const headers = new Headers({ "Cache-Control": "no-store" });
  const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
  try {
    const db = env.NEWSLETTER_DB;
    const media = env.PUBLISHER_MEDIA;
    const archive = env.ARCHIVE;
    // An upload the media bucket has expired is read from the archive's copy, when it has one.
    const bucket = media && withArchive(media, archive);
    const archived = archivedCheck(archive);
    /** Copies a queued post's uploads to the archive after the answer has gone. */
    const keep = (work: (archive: ArchiveBucket) => Promise<unknown>) => {
      if (archive) waitUntil(work(archive).catch((error) => console.error("Archiving a post's uploads failed", error)));
    };
    const helper = path.startsWith("helper/");
    if (helper) {
      if (!db || !(await authorizeHelper(request, db))) return json({ error: "Helper authentication required" }, 401);
    } else {
      const owner = await publisherSession(request);
      for (const cookie of owner.session.setCookies) headers.append("Set-Cookie", cookie);
      if (!owner.allowed) return json({ error: "Owner sign-in required" }, 403);
      if (request.method !== "GET" && !publisherSameOrigin(request)) return json({ error: "Invalid origin" }, 403);
    }
    // The Site tab: who looked at what on kualta.dev, kept apart from the publisher's storage.
    if (path === "site" || path === "site/visitor") {
      const response = await siteResponse(path, request, {
        stats: env.SITE_STATS,
        cache: env.ACTIVITY_CACHE,
        waitUntil,
        posts: postTitles,
      });
      for (const cookie of headers.getSetCookie()) response.headers.append("Set-Cookie", cookie);
      return response;
    }
    if (!db || !media || !bucket) return json({ error: "Publisher storage is not configured" }, 503);
    if (path.startsWith("helper/archive/")) {
      if (!archive) return json({ error: "The archive bucket isn't configured" }, 503);
      return await archiveResponse(path.slice("helper/archive/".length), request, { db, media, archive });
    }
    // The Footage tab: the ledger, and the footage archive's uploads, which run only while it's open.
    if (
      path === "footage" ||
      path.startsWith("footage/") ||
      path === "helper/footage" ||
      path === "helper/footage/watch" ||
      path === "helper/footage/mac" ||
      path === "helper/footage/lanes"
    ) {
      const response = await footageResponse(path, request, { media, archive });
      if (response) {
        // A session refreshed on the way in has to reach the browser, or its rotated sign-in is lost.
        for (const cookie of headers.getSetCookie()) response.headers.append("Set-Cookie", cookie);
        return response;
      }
    }
    // The Archive tab: the offloaded footage by shoot day, and its files streamed from the archive with Range.
    if (path.startsWith("archive/")) {
      if (!archive) return json({ error: "The archive bucket isn't configured" }, 503);
      const cache = (globalThis as { caches?: { default?: ResponseCache } }).caches?.default ?? null;
      const response = await archiveTabResponse(path, request, { archive, cache });
      if (response) {
        for (const cookie of headers.getSetCookie()) response.headers.append("Set-Cookie", cookie);
        return response;
      }
    }
    if (path === "pair" && request.method === "POST") {
      const token = [...crypto.getRandomValues(new Uint8Array(32))]
        .map((n) => n.toString(16).padStart(2, "0"))
        .join("");
      await db
        .prepare(
          "INSERT INTO publisher_helper (id, token_hash) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET token_hash = excluded.token_hash, last_seen = NULL, platforms = '[]', public_key = NULL",
        )
        .bind(await hashToken(token))
        .run();
      return json({ token });
    }
    if (path === "pair" && request.method === "DELETE") {
      await db.prepare("DELETE FROM publisher_helper WHERE id = 1").run();
      return json({ ok: true });
    }
    if (path === "analytics" && request.method === "GET") {
      const params = new URL(request.url).searchParams;
      return json(await analyticsPage(db, params.get("before"), parseKinds(params.get("kinds"))));
    }
    if (path === "analytics/overview" && request.method === "GET") {
      const params = new URL(request.url).searchParams;
      const utcOffset = Number(params.get("utcOffset") ?? 0);
      if (!Number.isInteger(utcOffset) || Math.abs(utcOffset) > 14 * 60) return json({ error: "Invalid offset" }, 400);
      return json(await analyticsOverview(db, utcOffset, parseKinds(params.get("kinds"))));
    }
    const thumbnailOf = path.match(/^jobs\/([^/]+)\/thumbnail$/)?.[1];
    if (thumbnailOf !== undefined && request.method === "PUT") {
      if (!validId(thumbnailOf)) return json({ error: "Invalid post" }, 400);
      if (Number(request.headers.get("Content-Length")) > MAX_THUMBNAIL)
        return json({ error: "A thumbnail can be up to 200 KB" }, 413);
      const type = request.headers.get("Content-Type") || "";
      const saved = await storeThumbnail(db, thumbnailOf, type, await request.arrayBuffer());
      return saved ? json({ ok: true }) : json({ error: "No such post" }, 404);
    }
    if (path.startsWith("thumbnails/") && request.method === "GET") {
      const id = path.slice("thumbnails/".length);
      if (!validId(id)) return json({ error: "Invalid post" }, 400);
      const thumbnail = await readThumbnail(db, id);
      if (!thumbnail) return json({ error: "No thumbnail" }, 404);
      // Its address changes with each new thumbnail, so the browser can keep this one.
      headers.set("Cache-Control", "private, max-age=31536000, immutable");
      headers.set("Content-Type", thumbnail.type);
      return new Response(thumbnail.data, { headers });
    }
    if (path.startsWith("analytics/") && request.method === "GET") {
      const id = path.slice("analytics/".length);
      if (!validId(id)) return json({ error: "Invalid post" }, 400);
      return json({ samples: await analyticsSeries(db, id) });
    }
    if (path === "analytics/refresh" && request.method === "POST") {
      const { job } = (await request.json()) as { job: string };
      if (!validId(job)) return json({ error: "Invalid post" }, 400);
      return json(await requestRefresh(db, job));
    }
    if (path === "helper/analytics-result" && request.method === "POST") {
      const data = (await request.json()) as { target_id: string; claim: string; metrics: unknown; error?: string };
      if (
        !validId(data.target_id) ||
        !validId(data.claim) ||
        (data.error !== undefined && (typeof data.error !== "string" || !data.error))
      )
        return json({ error: "Invalid analytics receipt" }, 400);
      await saveAnalytics(db, data.target_id, data.claim, data.metrics, data.error);
      return json({ ok: true });
    }
    if (path === "history" && request.method === "GET") {
      return json(await historyPage(db, new URL(request.url).searchParams.get("before"), undefined, archived));
    }
    // The Calendar's month, with the days around it its grid shows: at most about six weeks.
    if (path === "calendar" && request.method === "GET") {
      const params = new URL(request.url).searchParams;
      const from = Number(params.get("from"));
      const to = Number(params.get("to"));
      if (!Number.isInteger(from) || !Number.isInteger(to) || to <= from || to - from > 45 * 86_400_000)
        return json({ error: "Choose a month" }, 400);
      return json({ posts: await calendarPosts(db, from, to, undefined, archived) });
    }
    // The Pipeline: each piece of content from its idea to the post it went out as.
    if (path === "content" && request.method === "GET") return json({ items: await listContent(db) });
    if (path === "content" && request.method === "POST")
      return json(await createContent(db, await request.json()), 201);
    // The laptop's films: `film <number>` reads the piece a film is made from, and `film new` makes one, numbered
    // after the films on the laptop and in the archive (`after`) as well as after every piece.
    const numbered = path.match(/^helper\/content\/(\d{1,6})$/);
    if (numbered && request.method === "GET") {
      const item = await readNumbered(db, Number(numbered[1]));
      return item ? json(item) : json({ error: `No piece is numbered ${numbered[1]}` }, 404);
    }
    if (path === "helper/content" && request.method === "POST") {
      const { after = 0, ...fields } = (await request.json()) as { after?: unknown };
      if (typeof after !== "number" || !Number.isSafeInteger(after) || after < 0 || after > 99_999)
        return json({ error: "Invalid number" }, 400);
      return json(await createContent(db, fields, Date.now(), after), 201);
    }
    if (path.startsWith("content/")) {
      const id = path.slice("content/".length);
      if (!validId(id)) return json({ error: "Invalid content" }, 400);
      const missing = () => json({ error: "This piece was deleted" }, 404);
      if (request.method === "GET") {
        const item = await readContent(db, id);
        return item ? json(item) : missing();
      }
      if (request.method === "PATCH") {
        const item = await updateContent(db, id, await request.json());
        return item ? json(item) : missing();
      }
      if (request.method === "DELETE") return (await deleteContent(db, id)) ? json({ ok: true }) : missing();
    }
    if (path === "delete-publications" && request.method === "POST") {
      const data = (await request.json()) as { job: string; target?: string; confirmed?: boolean };
      if (!validId(data.job) || data.confirmed !== true || (data.target !== undefined && !validId(data.target)))
        return json({ error: "Confirm the post and destinations to delete" }, 400);
      const result = await queueDeletion(db, data.job, data.target);
      return json({ queued: result.meta.changes });
    }
    if (path === "helper/deletion-result" && request.method === "POST") {
      const data = (await request.json()) as { target_id: string; claim: string; state: string; message?: string };
      if (!validId(data.target_id) || !validId(data.claim) || !["deleted", "failed", "uncertain"].includes(data.state))
        return json({ error: "Invalid deletion result" }, 400);
      const result = await db
        .prepare(
          "UPDATE publisher_deletions SET state=?,message=?,finished_at=? WHERE target_id=? AND claim=? AND state IN ('working','uncertain')",
        )
        .bind(data.state, String(data.message || "").slice(0, 500), Date.now(), data.target_id, data.claim)
        .run();
      return json({ ok: result.meta.changes > 0 });
    }
    // What the helper keeps each post's public record in the owner's AT Protocol repository in step with.
    if (path === "helper/post-records" && request.method === "GET")
      return json(await postRecordPage(db, new URL(request.url).searchParams.get("before")));
    const recordOf = path.match(/^helper\/post-records\/([^/]+)(\/thumbnail)?$/);
    if (recordOf && request.method === "GET") {
      const [, id, picture] = recordOf;
      if (!validId(id)) return json({ error: "Invalid post" }, 400);
      if (!picture) return json({ job: await postRecordSource(db, id) });
      const thumbnail = await readThumbnail(db, id);
      if (!thumbnail) return json({ error: "No thumbnail" }, 404);
      headers.set("Content-Type", thumbnail.type);
      return new Response(thumbnail.data, { headers });
    }
    if (path === "status" && request.method === "GET") {
      const [helper, connections, signedOut] = await Promise.all([
        db.prepare("SELECT last_seen, platforms FROM publisher_helper WHERE id = 1").first(),
        db
          .prepare(
            "SELECT id, platform, action, state, confirmed, message FROM publisher_connections ORDER BY created_at DESC LIMIT 10",
          )
          .all(),
        readSignedOut(media),
      ]);
      return json({ helper, connections: connections.results, signedOut });
    }
    // Which connected browser accounts the laptop found signed out, sent when that changes.
    if (path === "helper/sessions" && request.method === "POST")
      return json({ signedOut: await saveSignedOut(media, await request.json().catch(() => null)) });
    if (path === "accounts" && request.method === "POST") {
      const data = (await request.json()) as {
        platform: Account;
        action: string;
        credentials?: unknown;
      };
      if (!accounts.includes(data.platform) || !["connect", "disconnect"].includes(data.action))
        return json({ error: "Invalid connection" }, 400);
      if (data.credentials !== undefined) return json({ error: "Refresh the composer to connect with OAuth" }, 400);
      const helper = await db
        .prepare("SELECT last_seen FROM publisher_helper WHERE id=1")
        .first<{ last_seen: number }>();
      if (!helper?.last_seen || Date.now() - helper.last_seen > 90_000)
        return json({ error: "Start your laptop helper first" }, 409);
      await db
        .prepare(
          "UPDATE publisher_connections SET state='failed', payload=NULL, message='Connection expired. Try again.' WHERE state IN ('queued','working') AND created_at < ?",
        )
        .bind(Date.now() - 15 * 60_000)
        .run();
      const id = crypto.randomUUID();
      const inserted = await db
        .prepare(
          "INSERT INTO publisher_connections(id,platform,action,payload,created_at) SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM publisher_connections WHERE state IN ('queued','working')) RETURNING id",
        )
        .bind(id, data.platform, data.action, null, Date.now())
        .first();
      return inserted ? json({ id }, 201) : json({ error: "Finish or cancel the current connection first" }, 409);
    }
    if (path.startsWith("accounts/") && request.method === "POST") {
      const id = path.slice("accounts/".length);
      const { action } = (await request.json()) as { action: string };
      if (!validId(id) || !["finish", "cancel"].includes(action))
        return json({ error: "Invalid connection action" }, 400);
      if (action === "cancel")
        await db
          .prepare(
            "UPDATE publisher_connections SET state='cancelled', payload=NULL WHERE id=? AND state IN ('queued','working')",
          )
          .bind(id)
          .run();
      else
        await db.prepare("UPDATE publisher_connections SET confirmed=1 WHERE id=? AND state='working'").bind(id).run();
      return json({ ok: true });
    }
    if (path.startsWith("helper/accounts/") && request.method === "GET") {
      const id = path.slice("helper/accounts/".length);
      if (!validId(id)) return json({ error: "Invalid connection" }, 400);
      return json(await db.prepare("SELECT state, confirmed FROM publisher_connections WHERE id=?").bind(id).first());
    }
    if (path === "helper/accounts/progress" && request.method === "POST") {
      const data = (await request.json()) as { id: string; claim: string; message: string };
      if (!validId(data.id) || !validId(data.claim) || typeof data.message !== "string")
        return json({ error: "Invalid connection progress" }, 400);
      const updated = await db
        .prepare("UPDATE publisher_connections SET message=? WHERE id=? AND claim=? AND state='working'")
        .bind(data.message.slice(0, 500), data.id, data.claim)
        .run();
      return json({ ok: updated.meta.changes > 0 });
    }
    if (path === "helper/accounts/result" && request.method === "POST") {
      const data = (await request.json()) as {
        id: string;
        claim: string;
        state: string;
        message?: string;
      };
      if (!validId(data.id) || !validId(data.claim) || !["succeeded", "failed"].includes(data.state))
        return json({ error: "Invalid connection result" }, 400);
      const updated = await db
        .prepare(
          "UPDATE publisher_connections SET state=?,message=?,payload=NULL WHERE id=? AND claim=? AND state='working'",
        )
        .bind(data.state, String(data.message || "").slice(0, 500), data.id, data.claim)
        .run();
      return json({ ok: updated.meta.changes > 0 });
    }
    if (path === "helper/drafts/check" && request.method === "POST") {
      checkDraftText(await request.json());
      return json({ ok: true });
    }
    if (path === "helper/drafts" && request.method === "POST")
      return json({ id: await saveDraft(bucket, await request.json()) }, 201);
    if (path === "drafts" && request.method === "GET") {
      const drafts = await listDrafts(bucket, async (videos) => {
        const posted = new Set<string>();
        // D1 binds up to 100 values a statement.
        for (let i = 0; i < videos.length; i += 90) {
          const ids = videos.slice(i, i + 90);
          const { results } = await db
            .prepare(
              `SELECT id FROM publisher_media WHERE job_id IS NOT NULL AND id IN (${ids.map(() => "?").join(",")})`,
            )
            .bind(...ids)
            .all<{ id: string }>();
          for (const { id } of results) posted.add(id);
        }
        return posted;
      });
      return json({ drafts });
    }
    /** Drops the records of uploads no job holds and says which they were. The record goes first, so nothing can be
     * queued with an upload being removed. */
    const release = async (uploads: string[]) => {
      if (!uploads.length) return [];
      const marks = uploads.map(() => "?").join(",");
      const { results } = await db
        .prepare(`DELETE FROM publisher_media WHERE job_id IS NULL AND id IN (${marks}) RETURNING id`)
        .bind(...uploads)
        .all<{ id: string }>();
      return results.map((row) => row.id);
    };
    if (path === "drafts" && request.method === "POST")
      return json({ id: (await saveComposerDraft(bucket, await request.json())).id }, 201);
    if (path.startsWith("drafts/")) {
      const id = path.slice("drafts/".length);
      if (!validId(id)) return json({ error: "Invalid draft" }, 400);
      if (request.method === "GET") {
        const draft = await readDraft(bucket, id);
        return draft ? json(draft) : json({ error: "This draft has expired or was already posted" }, 404);
      }
      if (request.method === "PUT") {
        // The composer saves the owner's edits as they type; uploads it no longer uses go, as a deleted draft's do.
        const { released } = await saveComposerDraft(bucket, await request.json(), id);
        const free = await release(released);
        if (free.length) await bucket.delete(free);
        return json({ id });
      }
      if (request.method === "DELETE") {
        await deleteDraft(bucket, id, release);
        return json({ ok: true });
      }
    }
    if ((path === "media" || path === "helper/media") && request.method === "POST") {
      const type = request.headers.get("Content-Type") || "";
      const kind = type.startsWith("image/") ? "photo" : type.startsWith("video/") ? "video" : null;
      if (!kind) return json({ error: "Choose a photo or video" }, 400);
      const max = kind === "photo" ? 30_000_000 : 90_000_000;
      const length = Number(request.headers.get("Content-Length"));
      if (!length || length > max) return json({ error: "Photos can be up to 30 MB; videos up to 90 MB" }, 413);
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength !== length) return json({ error: "Incomplete upload" }, 400);
      const id = crypto.randomUUID();
      await bucket.put(id, bytes, { httpMetadata: { contentType: type } });
      try {
        await db
          .prepare("INSERT INTO publisher_media (id, kind, name, created_at) VALUES (?, ?, ?, ?)")
          .bind(id, kind, "media", Date.now())
          .run();
      } catch (error) {
        await bucket.delete(id);
        throw error;
      }
      return json({ id });
    }
    if (path === "translate" && request.method === "POST") {
      if (!env.ANTHROPIC_API_KEY)
        return json({ error: "Add ANTHROPIC_API_KEY to the Worker's secrets to translate" }, 503);
      const input = (await request.json()) as { title?: unknown; text?: unknown; tags?: unknown };
      const title = typeof input.title === "string" ? input.title.slice(0, 100) : "";
      const text = typeof input.text === "string" ? input.text.slice(0, 5000) : "";
      if (!title.trim() && !text.trim()) return json({ error: "Write the post before translating it" }, 400);
      const tags = Array.isArray(input.tags) ? input.tags.filter(isTag).slice(0, 30) : [];
      try {
        return json(
          await translateForXiaohongshu(
            { title, text, tags },
            { apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL || undefined },
          ),
        );
      } catch (error) {
        return json({ error: (error as Error).message }, 502);
      }
    }
    if (path === "crosspost" && request.method === "POST")
      return json({ platforms: await addDestinations(db, bucket, (await request.json()) as Record<string, unknown>) });
    if (path === "replace-media" && request.method === "POST") {
      const input = (await request.json()) as MediaReplacement;
      await replaceMedia(db, bucket, input);
      const job = input.job;
      if (validId(job)) keep((archive) => archivePost(db, media, archive, job));
      return json({ ok: true });
    }
    if (path === "link" && request.method === "POST")
      return json(await linkPublication(db, (await request.json()) as Record<string, unknown>), 201);
    if (path === "unlink" && request.method === "POST") {
      const data = (await request.json()) as { job: string; target: string };
      if (!validId(data.job) || !validId(data.target)) return json({ error: "Invalid post" }, 400);
      return json({ ok: await unlinkPublication(db, data.job, data.target) });
    }
    if (path === "jobs" && request.method === "POST") {
      // The Pipeline piece the composer linked, which moves to Posted with it; without one the post gets its own.
      const content = new URL(request.url).searchParams.get("content");
      if (content !== null && !validId(content)) return json({ error: "Invalid content" }, 400);
      const post = validatePost(await request.json());
      const existing = await db
        .prepare("SELECT payload FROM publisher_jobs WHERE id = ?")
        .bind(post.id)
        .first<{ payload: string }>();
      if (existing)
        return existing.payload === JSON.stringify(post)
          ? json({ id: post.id })
          : json({ error: "Post identifier already used" }, 409);
      const uploads = postUploads(post).map((upload) => upload.id);
      // The bucket removes an upload a month after it went up, so a scheduled post must go out before its first one does.
      let expires = Number.POSITIVE_INFINITY;
      for (const { id, kind } of postUploads(post)) {
        const media = await db
          .prepare("SELECT kind, job_id, created_at FROM publisher_media WHERE id = ?")
          .bind(id)
          .first<{ kind: string; job_id: string | null; created_at: number }>();
        if (!media || media.kind !== kind || media.job_id)
          return json({ error: "Media is missing or already queued" }, 400);
        expires = Math.min(expires, media.created_at + UPLOAD_LIFETIME - EXPIRY_MARGIN);
      }
      const latest = Math.max(0, ...Object.values(post.schedule ?? {}));
      if (latest > expires)
        return json(
          {
            error: `This post's uploads expire ${new Date(expires).toUTCString()}. Schedule it before then.`,
          },
          400,
        );
      // One batch, undone whole if another piece took the number its piece chose, so it can go again as it is.
      await numbering(() =>
        db.batch([
          db
            .prepare("INSERT INTO publisher_jobs (id, payload, created_at) VALUES (?, ?, ?)")
            .bind(post.id, JSON.stringify(post), Date.now()),
          ...uploads.map((id) => db.prepare("UPDATE publisher_media SET job_id = ? WHERE id = ?").bind(post.id, id)),
          ...post.platforms.map((platform) =>
            db
              .prepare("INSERT INTO publisher_targets (id, job_id, platform, scheduled_at) VALUES (?, ?, ?, ?)")
              .bind(crypto.randomUUID(), post.id, platform, post.schedule?.[platform] ?? null),
          ),
          ...placeJob(db, post, content),
        ]),
      );
      // Its uploads go to the archive now, so retries and crossposts work after the media bucket expires them.
      keep((archive) => archiveUploads(media, archive, postMedia(post)));
      return json({ id: post.id }, 201);
    }
    // When each platform last posted or is scheduled to, for the composer's "Next free slot": a week back and on.
    if (path === "schedule" && request.method === "GET") {
      const since = Date.now() - WEEK;
      const { results } = await db
        .prepare(
          `SELECT platform, COALESCE(scheduled_at, finished_at, started_at, ?) AS at FROM publisher_targets
           WHERE state IN ('queued','working','succeeded') AND COALESCE(scheduled_at, finished_at, started_at, ?) >= ?`,
        )
        .bind(Date.now(), Date.now(), since)
        .all<{ platform: string; at: number }>();
      const busy: Record<string, number[]> = {};
      for (const { platform, at } of results) (busy[platform] ??= []).push(at);
      return json({ busy });
    }
    if (path === "helper/heartbeat" && request.method === "POST") {
      await db.prepare("UPDATE publisher_helper SET last_seen = ? WHERE id = 1").bind(Date.now()).run();
      return json({ ok: true });
    }
    if (path === "helper/claim" && request.method === "POST") {
      const input = (await request.json()) as {
        platforms?: unknown;
        /** Connected browser accounts whose profile has lost its sign-in: their posts wait, as a disconnected one's do. */
        signedOut?: unknown;
        deletePublications?: boolean;
        analytics?: boolean;
        /** The helper publishes photo posts to TikTok and YouTube, and mixed posts to Farcaster and Lens. */
        carousels?: boolean;
      };
      const connected = accounts.filter((a) => Array.isArray(input.platforms) && input.platforms.includes(a));
      // Posts go only to destinations; the archive accounts are listed as connected, for the composer to show.
      const signedOut = signedOutOf(input.signedOut);
      const supported = platforms.filter((p) => connected.includes(p) && !signedOut.includes(p));
      await db
        .prepare("UPDATE publisher_helper SET last_seen = ?, platforms = ? WHERE id = 1")
        .bind(Date.now(), JSON.stringify(connected))
        .run();
      const connection = await claimConnection(db);
      if (connection) return json({ connection, target: null });
      const connecting = await db
        .prepare(`SELECT id FROM publisher_connections WHERE ${OPEN_CONNECTION} AND state='working' LIMIT 1`)
        .first();
      if (connecting) return json({ target: null });
      const deletion = input.deletePublications === true ? await claimDeletion(db, supported) : null;
      if (deletion) {
        const target = await db.prepare("SELECT * FROM publisher_targets WHERE id=?").bind(deletion.target_id).first();
        const job = await db
          .prepare("SELECT j.payload FROM publisher_jobs j JOIN publisher_targets t ON t.job_id=j.id WHERE t.id=?")
          .bind(deletion.target_id)
          .first<{ payload: string }>();
        return json({ deletion: { ...deletion, target, post: JSON.parse(job!.payload) } });
      }
      const target = await claimTarget(db, supported, { carousels: input.carousels === true });
      if (!target) {
        const metricClaim =
          input.analytics === true
            ? await claimAnalytics(db, [
                ...new Set([...supported, "grain", "bluesky", "farcaster", "lens"]),
              ] as (typeof platforms)[number][])
            : null;
        if (!metricClaim) return json({ target: null });
        const publication = await db
          .prepare("SELECT * FROM publisher_targets WHERE id=?")
          .bind(metricClaim.target_id)
          .first();
        return json({ analytics: { ...metricClaim, target: publication } });
      }
      const job = await db
        .prepare("SELECT payload FROM publisher_jobs WHERE id = ?")
        .bind(target.job_id)
        .first<{ payload: string }>();
      return json({ target, post: JSON.parse(job!.payload) });
    }
    if ((path.startsWith("helper/media/") || path.startsWith("media/")) && request.method === "GET") {
      const id = path.slice(path.lastIndexOf("/") + 1);
      if (!validId(id)) return json({ error: "Invalid media" }, 400);
      const object = await bucket.get(id);
      if (!object) return json({ error: MEDIA_EXPIRED }, 404);
      headers.set("Content-Type", object.httpMetadata?.contentType || "application/octet-stream");
      // The composer shows how much of a draft's video has arrived.
      if (object.size) headers.set("Content-Length", String(object.size));
      return new Response(object.body, { headers });
    }
    if (path === "helper/result" && request.method === "POST") {
      const data = (await request.json()) as Record<string, unknown>;
      if (
        !validId(data.id) ||
        !validId(data.claim) ||
        !["succeeded", "failed", "uncertain"].includes(String(data.state))
      )
        return json({ error: "Invalid result" }, 400);
      const url = typeof data.url === "string" && /^https:\/\//.test(data.url) ? data.url.slice(0, 2000) : null;
      if (data.state === "succeeded" && !url) return json({ error: "A confirmed post URL is required" }, 400);
      const result = await db
        .prepare(
          "UPDATE publisher_targets SET state = ?, message = ?, url = ?, finished_at = ? WHERE id = ? AND claim = ? AND state IN ('working','uncertain')",
        )
        .bind(data.state, String(data.message || "").slice(0, 500), url, Date.now(), data.id, data.claim)
        .run();
      return json({ ok: result.meta.changes > 0 });
    }
    if (path === "stop" && request.method === "POST") {
      const data = (await request.json()) as { job: string; target: string };
      if (!validId(data.job) || !validId(data.target)) return json({ error: "Invalid post" }, 400);
      return json({ ok: await stopTarget(db, data.job, data.target) });
    }
    if (path === "reschedule" && request.method === "POST") {
      const data = (await request.json()) as { job: string; target: string; at: unknown };
      if (!validId(data.job) || !validId(data.target)) return json({ error: "Invalid post" }, 400);
      if (!(await rescheduleTarget(db, data.job, data.target, data.at, archived)))
        return json({ error: "It's publishing or done by now, so its time can't change." }, 409);
      return json({ ok: true });
    }
    if (path === "edit" && request.method === "POST") {
      const data = (await request.json()) as PostEdit & { job: string };
      if (!validId(data?.job)) return json({ error: "Invalid post" }, 400);
      if (!(await editPost(db, data.job, data)))
        return json({ error: "It's out everywhere by now, so its words can't change." }, 409);
      return json({ ok: true });
    }
    if (path === "mark-published" && request.method === "POST") {
      const data = (await request.json()) as { job: string; target: string; url: unknown };
      if (!validId(data.job) || !validId(data.target)) return json({ error: "Invalid post" }, 400);
      if (typeof data.url !== "string" || data.url.length > 2000 || !/^https:\/\/\S+$/.test(data.url))
        return json({ error: "Paste the post's full link, starting with https://" }, 400);
      return json({ ok: await markPublished(db, data.job, data.target, data.url) });
    }
    if (path.startsWith("helper/targets/") && request.method === "GET") {
      const id = path.slice("helper/targets/".length);
      const claim = new URL(request.url).searchParams.get("claim");
      if (!validId(id) || !validId(claim)) return json({ error: "Invalid target" }, 400);
      return json({ active: await targetActive(db, id, claim) });
    }
    if (path === "retry" && request.method === "POST") {
      const data = (await request.json()) as { job: string; target: string; checked: boolean };
      if (!validId(data.job) || !validId(data.target) || data.checked !== true)
        return json({ error: "Confirm the destination has no duplicate first" }, 400);
      return json({ ok: await retryTarget(db, bucket, data.job, data.target) });
    }
    if (path.startsWith("jobs/") && request.method === "DELETE") {
      const id = path.slice(5);
      if (!validId(id)) return json({ error: "Invalid post" }, 400);
      const published = await db
        .prepare(
          "SELECT id FROM publisher_targets WHERE job_id=? AND (state IN ('succeeded','uncertain') OR id IN (SELECT target_id FROM publisher_deletions)) LIMIT 1",
        )
        .bind(id)
        .first();
      if (published)
        return json({ error: "Published history is retained. Delete publications from History instead." }, 409);
      await db
        .prepare(
          "UPDATE publisher_targets SET state = 'failed', message = 'Cancelled by owner' WHERE job_id = ? AND state = 'queued'",
        )
        .bind(id)
        .run();
      if (await db.prepare("SELECT id FROM publisher_targets WHERE job_id = ? AND state = 'working'").bind(id).first())
        return json({ error: "Wait for the active upload to finish" }, 409);
      // Delete DB state first: no helper may claim queued targets during cleanup.
      const media = await db.prepare("SELECT id FROM publisher_media WHERE job_id = ?").bind(id).all<{ id: string }>();
      await db.batch([
        db.prepare("DELETE FROM publisher_targets WHERE job_id = ?").bind(id),
        db.prepare("DELETE FROM publisher_thumbnails WHERE job_id = ?").bind(id),
        ...releaseJob(db, id),
        db.prepare("DELETE FROM publisher_jobs WHERE id = ?").bind(id),
        db.prepare("DELETE FROM publisher_media WHERE job_id = ?").bind(id),
      ]);
      if (media.results.length) await bucket.delete(media.results.map((m) => m.id));
      return json({ ok: true });
    }
    return json({ error: "Not found" }, 404);
  } catch (error) {
    if (error instanceof SyntaxError) return json({ error: "Invalid request" }, 400);
    // Validation errors are safe; storage/session exceptions must not expose internals.
    const message = error instanceof Error ? error.message : "";
    const safe =
      error instanceof PostError ||
      /^(Invalid post|Choose |Add a title|Caption or alt|Unsupported destination|Grain supports|Bluesky captions|X captions|Instagram captions|Xiaohongshu supports)/.test(
        message,
      );
    return json(
      {
        error: safe ? message : "Publisher unavailable. Check storage and session configuration.",
      },
      safe ? 400 : 503,
    );
  }
};
