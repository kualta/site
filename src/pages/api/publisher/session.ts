import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { cookie, endSession, isOwner, publisherSameOrigin, SESSION_COOKIE } from "@/lib/publisher/auth";

export const prerender = false;
const headers = { "Cache-Control": "no-store" };
const unavailable = () => Response.json({ error: "Sign-in isn't available right now." }, { status: 503, headers });

export const GET: APIRoute = async ({ request }) => {
  try {
    return Response.json({ allowed: await isOwner(request, env) }, { headers });
  } catch {
    return unavailable();
  }
};

/** Signs this browser out. */
export const DELETE: APIRoute = async ({ request }) => {
  if (!publisherSameOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403, headers });
  try {
    if (env.NEWSLETTER_DB) await endSession(request, env.NEWSLETTER_DB);
  } catch {
    return unavailable();
  }
  return Response.json({ ok: true }, { headers: { ...headers, "Set-Cookie": cookie(request, SESSION_COOKIE) } });
};
