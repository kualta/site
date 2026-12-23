import type { APIRoute } from "astro";
import { signInClientMetadata } from "@/lib/publisher/sign-in";

// The owner's sign-in reads as this client to the account's host, which fetches it by its client_id.
export const prerender = false;
export const GET: APIRoute = () =>
  new Response(JSON.stringify(signInClientMetadata), {
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600",
    },
  });
