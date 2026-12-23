import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeOAuthClient } from "@atproto/oauth-client-node";
import { clientMetadata as publisherMetadata, createOAuth, ensureClientKey } from "../../../scripts/publisher/oauth.mjs";
import { GET } from "../../pages/oauth-client-metadata.json";
import { blueskyClientMetadata } from "../bluesky/metadata";
import { isOwner } from "./auth";
import { beginSignIn, finishSignIn, signInClientMetadata } from "./sign-in";
import { other, owner, signInDatabase } from "./sign-in.fixture";

const site = "https://post.kualta.dev";

/** The accounts' host, as the OAuth client meets it: PLC, the PDS and its authorization server, in one `fetch`. */
function accountHost() {
  const pds = "https://pds.example";
  const requests = new Map<string, URLSearchParams>();
  const codes = new Map<string, { did: string; request: URLSearchParams }>();
  const grants = new Map<string, { did: string; client: string }>();
  const revoked: string[] = [];
  const base64url = async (text: string) =>
    Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("base64url");
  async function fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const did = decodeURIComponent(url.pathname.slice(1));
    if (url.host === "plc.directory")
      return Response.json({
        "@context": ["https://www.w3.org/ns/did/v1"],
        id: did,
        alsoKnownAs: [`at://${did === owner ? "owner" : "other"}.example`],
        service: [{ id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: pds }],
      });
    if (url.pathname === "/.well-known/oauth-protected-resource")
      return Response.json({ resource: pds, authorization_servers: [pds] });
    if (url.pathname === "/.well-known/oauth-authorization-server")
      return Response.json({
        issuer: pds,
        authorization_endpoint: `${pds}/authorize`,
        token_endpoint: `${pds}/token`,
        revocation_endpoint: `${pds}/revoke`,
        pushed_authorization_request_endpoint: `${pds}/par`,
        require_pushed_authorization_requests: true,
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
        dpop_signing_alg_values_supported: ["ES256"],
        token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
        token_endpoint_auth_signing_alg_values_supported: ["ES256"],
        code_challenge_methods_supported: ["S256"],
        response_types_supported: ["code"],
      });
    const form = new URLSearchParams(await request.text());
    if (url.pathname === "/par") {
      const uri = `urn:request:${crypto.randomUUID()}`;
      requests.set(uri, form);
      return Response.json({ request_uri: uri, expires_in: 60 }, { status: 201 });
    }
    if (url.pathname === "/token") {
      const code = codes.get(form.get("code") ?? "");
      codes.delete(form.get("code") ?? "");
      if (!code || (await base64url(form.get("code_verifier") ?? "")) !== code.request.get("code_challenge"))
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      const token = `token-${crypto.randomUUID()}`;
      grants.set(token, { did: code.did, client: form.get("client_id") ?? "" });
      const scope = code.request.get("scope");
      return Response.json({ access_token: token, token_type: "DPoP", sub: code.did, scope, expires_in: 3600 });
    }
    if (url.pathname === "/revoke") {
      const token = form.get("token") ?? "";
      if (grants.delete(token)) revoked.push(token);
      return Response.json({});
    }
    return new Response(null, { status: 404 });
  }
  /** Where the host sends the browser once `did` approves the page at `address`, or turns it down. */
  function answer(address: string, did: string, error?: string): string {
    const request = requests.get(new URL(address).searchParams.get("request_uri") ?? "");
    if (!request) throw new Error("No such request");
    const back = new URL(request.get("redirect_uri") ?? "");
    back.searchParams.set("iss", pds);
    back.searchParams.set("state", request.get("state") ?? "");
    if (error) back.searchParams.set("error", error);
    else {
      const code = `code-${crypto.randomUUID()}`;
      codes.set(code, { did, request });
      back.searchParams.set("code", code);
    }
    return back.href;
  }
  return { fetch, answer, requests, grants, revoked };
}

function setup() {
  const host = accountHost();
  const { sql, db } = signInDatabase();
  const env = { NEWSLETTER_DB: db, PUBLISHER_OWNER_DID: owner };
  const network = { fetch: host.fetch };
  const begin = async (returnTo?: unknown) => {
    const started = await beginSignIn(new Request(`${site}/api/publisher/sign-in`), env, returnTo, network);
    if (!started) throw new Error("Sign-in did not begin");
    return { url: started.url, cookie: started.setCookie.split(";")[0], setCookie: started.setCookie };
  };
  const finish = async (address: string, cookie?: string) => {
    const response = await finishSignIn(new Request(address, { headers: cookie ? { Cookie: cookie } : {} }), env, network);
    const session = response.headers.getSetCookie().find((c) => c.startsWith("__Host-publisher-session="));
    return { response, location: response.headers.get("Location"), session: session?.split(";")[0] };
  };
  const admitted = (cookie?: string) => isOwner(new Request(site, { headers: { Cookie: cookie ?? "" } }), env);
  return { host, sql, env, network, begin, finish, admitted };
}

test("the owner signs in, returns to where they were, and leaves no grant behind", async () => {
  const { host, sql, begin, finish, admitted } = setup();
  const { url, cookie, setCookie } = await begin("/analytics?range=30&signin=expired");
  expect(setCookie).toMatch(/^__Host-publisher-sign-in=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
  const [asked] = host.requests.values();
  expect(Object.fromEntries(asked)).toMatchObject({
    client_id: `${site}/oauth-client-metadata.json`,
    redirect_uri: `${site}/auth/owner`,
    scope: "atproto",
    login_hint: "owner.example",
  });
  expect(JSON.stringify(sql.query("SELECT * FROM publisher_sign_ins").all())).not.toContain(cookie.split("=")[1]);

  const { response, location, session } = await finish(host.answer(url, owner), cookie);
  expect(response.status).toBe(303);
  expect(location).toBe(`${site}/analytics?range=30`);
  expect(await admitted(session)).toBe(true);
  expect(response.headers.getSetCookie()).toContain(
    "__Host-publisher-sign-in=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure",
  );
  expect(host.grants.size).toBe(0);
  expect(sql.query("SELECT * FROM publisher_sign_ins").all()).toEqual([]);
});

test("another account is refused by its DID, whatever its handle, and its grant is given back", async () => {
  const { host, begin, finish, sql } = setup();
  const { url, cookie } = await begin("/history");
  const { location, session } = await finish(host.answer(url, other), cookie);
  expect(location).toBe(`${site}/history?signin=denied`);
  expect(session).toBeUndefined();
  expect(sql.query("SELECT * FROM publisher_sessions").all()).toEqual([]);
  expect(host.revoked).toHaveLength(1);
});

test("an answer works once, in time, and only in the browser that asked", async () => {
  const { host, sql, begin, finish } = setup();
  const { url, cookie } = await begin("/history");
  const address = host.answer(url, owner);
  const stranger = await begin();
  for (const elsewhere of [undefined, stranger.cookie]) {
    const refused = await finish(address, elsewhere);
    expect(refused.location).toBe(`${site}/?signin=expired`);
    expect(refused.session).toBeUndefined();
  }
  expect((await finish(address, cookie)).session).toBeDefined();
  expect((await finish(address, cookie)).location).toBe(`${site}/?signin=expired`);

  const late = await begin();
  sql.exec("UPDATE publisher_sign_ins SET expires_at = 1");
  expect((await finish(host.answer(late.url, owner), late.cookie)).session).toBeUndefined();
  await begin();
  expect(sql.query("SELECT count(*) AS n FROM publisher_sign_ins").get()).toEqual({ n: 1 });
});

test("a cancelled or broken answer says which, where the sign-in began", async () => {
  const { host, begin, finish } = setup();
  const cancelled = await begin("/calendar");
  expect((await finish(host.answer(cancelled.url, owner, "access_denied"), cancelled.cookie)).location).toBe(
    `${site}/calendar?signin=cancelled`,
  );
  const broken = await begin("/calendar");
  const address = new URL(host.answer(broken.url, owner));
  address.searchParams.set("code", "forged");
  const { location, session } = await finish(address.href, broken.cookie);
  expect(location).toBe(`${site}/calendar?signin=failed`);
  expect(session).toBeUndefined();
});

test("a sign-in only ever returns to the publisher", async () => {
  const { host, begin, finish } = setup();
  for (const [returnTo, location] of [
    ["https://evil.example/", `${site}/`],
    ["//evil.example/", `${site}/`],
    ["/.//evil.example/", `${site}//evil.example/`],
    ["http://[", `${site}/`],
    [{ path: "/" }, `${site}/`],
  ]) {
    const { url, cookie } = await begin(returnTo);
    expect((await finish(host.answer(url, owner), cookie)).location).toBe(location as string);
  }
});

test("sign-in stays shut without an owner, storage or its own address", async () => {
  const { host, env, network } = setup();
  const attempt = async (url: string, configured: Parameters<typeof beginSignIn>[1]) => {
    expect(await beginSignIn(new Request(url), configured, "/", network)).toBeUndefined();
    expect((await finishSignIn(new Request(url), configured, network)).status).toBe(503);
  };
  await attempt(site, { ...env, PUBLISHER_OWNER_DID: undefined });
  await attempt(site, { ...env, PUBLISHER_OWNER_DID: "owner.example" });
  await attempt(site, { ...env, NEWSLETTER_DB: undefined });
  await attempt("https://kualta.dev/", env);
  expect(host.requests.size).toBe(0);
});

test("a redirect from the account's host is refused", async () => {
  const { env } = setup();
  const fetch = async () => new Response(null, { status: 302, headers: { Location: "https://evil.example/" } });
  await expect(beginSignIn(new Request(site), env, "/", { fetch })).rejects.toThrow();
});

test("each origin serves its own client at the one path", async () => {
  const served = async (origin: string) => {
    const url = new URL("/oauth-client-metadata.json", origin);
    return (await GET({ url } as Parameters<typeof GET>[0])).json();
  };
  expect(await served(site)).toEqual(signInClientMetadata);
  expect(signInClientMetadata.client_id).toBe(`${site}/oauth-client-metadata.json`);
  for (const origin of ["https://kualta.dev", "https://preview.example"])
    expect(await served(origin)).toEqual(blueskyClientMetadata(origin));
});

test("signing in leaves the laptop's posting grant alone", async () => {
  expect(signInClientMetadata.client_id).not.toBe(publisherMetadata.client_id);
  const { host, begin, finish } = setup();
  const dir = await mkdtemp(join(tmpdir(), "owner-sign-in-"));
  const { jwk } = await ensureClientKey(join(dir, "oauth/client-key.json"), "test-key");
  const helper = await createOAuth(dir, {
    port: 0,
    metadata: { ...publisherMetadata, jwks: { keys: [jwk] } },
    clientFactory: (options: ConstructorParameters<typeof NodeOAuthClient>[0]) =>
      new NodeOAuthClient({ ...options, fetch: host.fetch as typeof globalThis.fetch, handleResolver: site }),
    // The laptop's browser: the owner approves, and kualta.dev/auth/publisher sends the answer on to the helper.
    open: async () =>
      ({
        pages: () => [
          {
            goto: async (url: string) => {
              await globalThis.fetch(helper.callback + new URL(host.answer(url, owner)).search);
            },
          },
        ],
        close: async () => {},
      }) as any,
  });
  try {
    await helper.connect(async () => {});
    const posting = [...host.grants];
    expect(posting.map(([, grant]) => grant.client)).toEqual([publisherMetadata.client_id]);

    for (const did of [owner, owner, other]) {
      const { url, cookie } = await begin();
      await finish(host.answer(url, did), cookie);
    }
    expect(host.revoked).toHaveLength(3);
    expect([...host.grants]).toEqual(posting);
    expect((await helper.agent()).agent).toBeDefined();
  } finally {
    await helper.close();
    await rm(dir, { recursive: true, force: true });
  }
});
