import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { cookie, endSession, isOwner, publisherSameOrigin, SESSION_COOKIE } from "@/lib/publisher/auth";

export const prerender = false;
const headers = { "Cache-Control": "no-store" };

export const GET: APIRoute = async ({ request }) =>
  Response.json({ allowed: await isOwner(request, env) }, { headers });

/** Signs this browser out. */
export const DELETE: APIRoute = async ({ request }) => {
  if (!publisherSameOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403, headers });
  if (env.NEWSLETTER_DB) await endSession(request, env.NEWSLETTER_DB);
  return Response.json({ ok: true }, { headers: { ...headers, "Set-Cookie": cookie(request, SESSION_COOKIE) } });
};
