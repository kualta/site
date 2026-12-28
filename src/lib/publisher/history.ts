import type { NewsletterDB } from "../newsletter/types";
import { EARLIER_SIGN_IN, SIGN_INS, postMedia, validId, type Post } from "./server";
import type { Platform, PostKind } from "./presets";
import { EXPIRY_MARGIN, UPLOAD_LIFETIME } from "./schedule";
import type { ArchivedCheck } from "./archive";

/**
 * `kinds` keeps only posts of those kinds; without it every post is listed. `archived` says which uploads the archive
 * holds a copy of, and those never expire.
 */
export async function historyPage(
  db: NewsletterDB,
  cursor: string | null,
  kinds?: readonly PostKind[],
  archived?: ArchivedCheck,
) {
  const [timestamp, id] = cursor?.split(":") || [];
  if (cursor && (!/^\d+$/.test(timestamp) || !validId(id))) throw new Error("Invalid history cursor");
  const conditions: string[] = [];
  const values: (string | number)[] = [];
  if (cursor) {
    conditions.push("(created_at < ? OR (created_at = ? AND id < ?))");
    values.push(Number(timestamp), Number(timestamp), id);
  }
  if (kinds) {
    conditions.push(`json_extract(payload,'$.kind') IN (${kinds.map(() => "?").join(",")})`);
    values.push(...kinds);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  // Each with the number of the Pipeline piece it went out as, found by the post.
  const query = db.prepare(
    `SELECT id, payload, created_at, (SELECT MIN(c.number) FROM publisher_content c WHERE c.job_id = j.id) AS number
     FROM publisher_jobs j ${where} ORDER BY created_at DESC, id DESC LIMIT 21`,
  );
  const { results: jobs } = await (values.length ? query.bind(...values) : query).all<{
    id: string;
    payload: string;
    created_at: number;
    number: number | null;
  }>();
  const page = jobs.slice(0, 20).map((job) => ({ ...job, post: JSON.parse(job.payload) as Post }));
  if (!page.length) return { posts: [], next: null };
  // A video post's video can be uploaded again once it expires. At most 80 ids, each read by its key.
  const uploads = page.flatMap((job) => (job.post.kind === "video" ? postMedia(job.post) : []));
  const [{ results: targets }, { results: media }] = await Promise.all([
    db
      .prepare(
        `SELECT t.*, d.state AS deletion_state, d.message AS deletion_message, d.finished_at AS deleted_at,
     d.hide AS deletion_hide,
     ${EARLIER_SIGN_IN} AS earlier_sign_in
     FROM publisher_targets t LEFT JOIN publisher_deletions d ON d.target_id=t.id ${SIGN_INS}
     WHERE t.job_id IN (${page.map(() => "?").join(",")}) ORDER BY t.rowid`,
      )
      .bind(...page.map((job) => job.id))
      .all<{ id: string; job_id: string }>(),
    uploads.length
      ? db
          .prepare(`SELECT id, created_at FROM publisher_media WHERE id IN (${uploads.map(() => "?").join(",")})`)
          .bind(...uploads)
          .all<{ id: string; created_at: number }>()
      : { results: [] },
  ]);
  const uploaded = new Map(media.map((row) => [row.id, row.created_at]));
  const now = Date.now();
  const lapsed = (id: string) => (uploaded.get(id) ?? 0) + UPLOAD_LIFETIME - EXPIRY_MARGIN <= now;
  const stale = uploads.filter(lapsed);
  const kept = archived && stale.length ? await archived(stale) : new Set<string>();
  const last = page[page.length - 1];
  return {
    posts: page.map((job) => ({
      ...job,
      payload: undefined,
      targets: targets.filter((target) => target.job_id === job.id),
      // The uploads the bucket has removed by now, or will within the hour, and the archive holds no copy of.
      ...(job.post.kind === "video"
        ? { expired: postMedia(job.post).filter((id) => lapsed(id) && !kept.has(id)) }
        : {}),
    })),
    next: jobs.length > 20 ? `${last.created_at}:${last.id}` : null,
  };
}

/**
 * Takes down one publication, or without `target` every one the post has, once nothing of it is still publishing.
 * `hide` makes each private where its platform can, and deletes the rest.
 */
export async function queueDeletion(db: NewsletterDB, job: string, target: string | undefined, hide = false) {
  // Only confirmed publications with a URL can be deleted. Retry is explicit;
  // completed/active deletions never get replayed by repeated requests. One made private can still be deleted.
  return db
    .prepare(`INSERT INTO publisher_deletions(target_id,requested_at,hide)
    SELECT id, ?, ? FROM publisher_targets WHERE job_id=? AND state='succeeded' AND url IS NOT NULL
    ${
      target
        ? "AND id=?"
        : "AND NOT EXISTS (SELECT 1 FROM publisher_targets p WHERE p.job_id=publisher_targets.job_id AND p.state IN ('queued','working'))"
    }
    ON CONFLICT(target_id) DO UPDATE SET state='queued',claim=NULL,started_at=NULL,finished_at=NULL,message=NULL,requested_at=excluded.requested_at,hide=excluded.hide
    WHERE publisher_deletions.state IN ('failed','uncertain')
      OR (publisher_deletions.state='deleted' AND publisher_deletions.hide=1 AND excluded.hide=0)`)
    .bind(Date.now(), hide ? 1 : 0, job, ...(target ? [target] : []))
    .run();
}

/** `hides` is whether the helper can make posts private: one that can't would delete them, so it isn't given those. */
export async function claimDeletion(db: NewsletterDB, supported: Platform[], hides = false) {
  await db
    .prepare(
      "UPDATE publisher_deletions SET state='uncertain', message='Helper disconnected. Check the platform before retrying.' WHERE state='working' AND started_at < ?",
    )
    .bind(Date.now() - 15 * 60_000)
    .run();
  if (!supported.length) return null;
  return db
    .prepare(`UPDATE publisher_deletions SET state='working',claim=?,started_at=? WHERE target_id=(
    SELECT d.target_id FROM publisher_deletions d JOIN publisher_targets t ON t.id=d.target_id
    WHERE d.state='queued'${hides ? "" : " AND d.hide=0"} AND t.platform IN (${supported.map(() => "?").join(",")}) ORDER BY d.requested_at LIMIT 1
  ) AND state='queued' RETURNING *`)
    .bind(crypto.randomUUID(), Date.now(), ...supported)
    .first<{ target_id: string; claim: string }>();
}
