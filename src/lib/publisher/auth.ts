import type { NewsletterDB } from "@/lib/newsletter/types";
import { hashToken } from "./server";

export const PUBLISHER_ORIGIN = "https://post.kualta.dev";
export const SESSION_COOKIE = "publisher-session";
export const SESSION_LIFETIME = 30 * 24 * 60 * 60_000;

export interface OwnerEnv {
  NEWSLETTER_DB?: NewsletterDB;
  PUBLISHER_OWNER_DID?: string;
}

/** Where the owner can sign in: post.kualta.dev, or a development server on this machine. */
export function signInOrigin(url: URL, development = import.meta.env.DEV): string | undefined {
  if (url.origin === PUBLISHER_ORIGIN) return PUBLISHER_ORIGIN;
  return development && url.protocol === "http:" && url.hostname === "127.0.0.1" ? url.origin : undefined;
}

/** The one account the publisher admits; undefined when it isn't set up, and then nobody gets in. */
export function ownerDid(env: OwnerEnv): `did:plc:${string}` | undefined {
  const did = env.PUBLISHER_OWNER_DID;
  return did && /^did:plc:[a-z2-7]{24}$/.test(did) ? (did as `did:plc:${string}`) : undefined;
}

// A browser refuses `__Host-` and Secure cookies over the development server's http.
const cookieName = (name: string, url: URL) => (url.protocol === "https:" ? `__Host-${name}` : name);

export function readCookie(request: Request, name: string): string | undefined {
  const prefix = `${cookieName(name, new URL(request.url))}=`;
  const pair = request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((cookie) => cookie.startsWith(prefix));
  return pair?.slice(prefix.length) || undefined;
}

/** A `Set-Cookie` value; without a `value` it removes the cookie. */
export function cookie(request: Request, name: string, value = "", lifetime = 0): string {
  const url = new URL(request.url);
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${cookieName(name, url)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${lifetime / 1000}${secure}`;
}

export function randomToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

export async function isOwner(request: Request, env: OwnerEnv, now = Date.now()): Promise<boolean> {
  const did = ownerDid(env);
  const token = readCookie(request, SESSION_COOKIE);
  if (!did || !token || !env.NEWSLETTER_DB) return false;
  const session = await env.NEWSLETTER_DB.prepare(
    "SELECT did FROM publisher_sessions WHERE token_hash = ? AND expires_at > ?",
  )
    .bind(await hashToken(token), now)
    .first<{ did: string }>();
  return session?.did === did;
}

/** Signs the owner in on this browser, in place of the session it had, and returns the new session's cookie. */
export async function startSession(request: Request, db: NewsletterDB, did: string, now = Date.now()): Promise<string> {
  await endSession(request, db);
  const token = randomToken();
  await db.batch([
    db.prepare("DELETE FROM publisher_sessions WHERE expires_at <= ?").bind(now),
    db
      .prepare("INSERT INTO publisher_sessions (token_hash, did, expires_at) VALUES (?, ?, ?)")
      .bind(await hashToken(token), did, now + SESSION_LIFETIME),
  ]);
  return cookie(request, SESSION_COOKIE, token, SESSION_LIFETIME);
}

export async function endSession(request: Request, db: NewsletterDB): Promise<void> {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) await db.prepare("DELETE FROM publisher_sessions WHERE token_hash = ?").bind(await hashToken(token)).run();
}

export function publisherSameOrigin(request: Request): boolean {
  return request.headers.get("Origin") === new URL(request.url).origin;
}
