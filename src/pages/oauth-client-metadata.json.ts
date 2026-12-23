import type { APIRoute } from "astro";
import { blueskyClientMetadata } from "@/lib/bluesky/metadata";
import { PUBLISHER_ORIGIN } from "@/lib/publisher/auth";
import { signInClientMetadata } from "@/lib/publisher/sign-in";

// post.kualta.dev has the owner's sign-in here; every other origin has its visitors' Bluesky login.
export const prerender = false;
export const GET: APIRoute = ({ url }) => {
  const metadata = url.origin === PUBLISHER_ORIGIN ? signInClientMetadata : blueskyClientMetadata(url.origin);
  return new Response(JSON.stringify(metadata), {
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600",
    },
  });
};
