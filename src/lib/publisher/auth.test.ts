import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  endSession,
  isOwner,
  ownerDid,
  publisherSameOrigin,
  SESSION_LIFETIME,
  signInOrigin,
  startSession,
} from "./auth";
import { other, owner as did, signInDatabase } from "./sign-in.fixture";

const at = (cookie?: string, url = "https://post.kualta.dev/") =>
  new Request(url, { headers: cookie ? { Cookie: cookie } : {} });
const pair = (setCookie: string) => setCookie.split(";")[0];

test("a session admits the owner until it runs out, and keeps only its token's hash", async () => {
  const { sql, db } = signInDatabase();
  const env = { NEWSLETTER_DB: db, PUBLISHER_OWNER_DID: did };
  const setCookie = await startSession(at(), db, did, 1000);
  expect(setCookie).toMatch(
    /^__Host-publisher-session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/,
  );
  const token = pair(setCookie).split("=")[1];
  expect(JSON.stringify(sql.query("SELECT * FROM publisher_sessions").all())).not.toContain(token);
  expect(await isOwner(at(`theme=dark; ${pair(setCookie)}`), env, 1000)).toBe(true);
  expect(await isOwner(at(pair(setCookie)), env, 1000 + SESSION_LIFETIME)).toBe(false);
  expect(await isOwner(at(), env, 1000)).toBe(false);
  expect(await isOwner(at(`__Host-publisher-session=${"x".repeat(43)}`), env, 1000)).toBe(false);
  // The name without its prefix, which a page on another kualta.dev host could set.
  expect(await isOwner(at(`publisher-session=${token}`), env, 1000)).toBe(false);
});
test("without an owner, or its storage, nobody is admitted", async () => {
  const { db } = signInDatabase();
  const session = at(pair(await startSession(at(), db, did)));
  expect(await isOwner(session, { NEWSLETTER_DB: db, PUBLISHER_OWNER_DID: did })).toBe(true);
  for (const PUBLISHER_OWNER_DID of [undefined, "", "kualta.dev", "did:plc:short", other])
    expect(await isOwner(session, { NEWSLETTER_DB: db, PUBLISHER_OWNER_DID })).toBe(false);
  expect(await isOwner(session, { PUBLISHER_OWNER_DID: did })).toBe(false);
});
test("signing out ends the session itself, and signing in again replaces it", async () => {
  const { sql, db } = signInDatabase();
  const env = { NEWSLETTER_DB: db, PUBLISHER_OWNER_DID: did };
  const first = at(pair(await startSession(at(), db, did)));
  const second = at(pair(await startSession(first, db, did)));
  expect(await isOwner(first, env)).toBe(false);
  expect(await isOwner(second, env)).toBe(true);
  await endSession(second, db);
  expect(await isOwner(second, env)).toBe(false);
  expect(sql.query("SELECT * FROM publisher_sessions").all()).toEqual([]);
});
test("the deployed owner is the site's own account", () => {
  const config = readFileSync("wrangler.jsonc", "utf8").match(/"PUBLISHER_OWNER_DID": "([^"]+)"/)?.[1];
  expect(ownerDid({ PUBLISHER_OWNER_DID: config })).toBe(did);
  expect(JSON.parse(readFileSync("atproto.config.json", "utf8")).did).toBe(did);
});
test("sign-in runs at post.kualta.dev, and on this machine only in development", () => {
  expect(signInOrigin(new URL("https://post.kualta.dev/history"))).toBe("https://post.kualta.dev");
  expect(signInOrigin(new URL("http://127.0.0.1:4321/publish"), true)).toBe("http://127.0.0.1:4321");
  expect(signInOrigin(new URL("http://127.0.0.1:4321/publish"), false)).toBeUndefined();
  for (const url of ["http://post.kualta.dev/", "https://kualta.dev/", "https://preview.workers.dev/"])
    expect(signInOrigin(new URL(url), true)).toBeUndefined();
});
test("publisher writes require an explicit same-origin request", () => {
  const write = (headers?: HeadersInit) =>
    publisherSameOrigin(new Request("https://post.kualta.dev/api/publisher/jobs", { headers }));
  expect(write({ Origin: "https://evil.example" })).toBe(false);
  expect(write({ Origin: "https://kualta.dev" })).toBe(false);
  expect(write()).toBe(false);
  expect(write({ Origin: "https://post.kualta.dev" })).toBe(true);
});
