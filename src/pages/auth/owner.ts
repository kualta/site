import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { finishSignIn, signInNetwork } from "@/lib/publisher/sign-in";

// Where the account's host sends the owner back (redirect_uris in src/lib/publisher/sign-in.ts).
export const prerender = false;
export const GET: APIRoute = ({ request }) => finishSignIn(request, env, signInNetwork(env));
