import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { publisherSameOrigin } from "@/lib/publisher/auth";
import { beginSignIn, signInNetwork } from "@/lib/publisher/sign-in";

export const prerender = false;

/** Begins the owner's sign-in and answers with the page to open, on the account's own host. */
export const POST: APIRoute = async ({ request }) => {
  const headers = new Headers({ "Cache-Control": "no-store" });
  const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
  if (!publisherSameOrigin(request)) return json({ error: "Invalid origin" }, 403);
  const body = await request.json().catch(() => null);
  try {
    const started = await beginSignIn(request, env, body?.returnTo, signInNetwork(env));
    if (!started) return json({ error: "Sign-in isn't set up here." }, 503);
    headers.set("Set-Cookie", started.setCookie);
    return json({ url: started.url });
  } catch (error) {
    console.error("Owner sign-in could not begin:", error instanceof Error ? error.message : "unknown");
    return json({ error: "Sign-in isn't available right now. Try again in a moment." }, 502);
  }
};
