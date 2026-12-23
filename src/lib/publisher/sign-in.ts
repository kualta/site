import {
  assertDidPlc,
  buildAtprotoLoopbackClientMetadata,
  didDocumentValidator,
  NodeOAuthClient,
  type NodeSavedSession,
  type NodeSavedState,
  OAuthCallbackError,
  type OAuthClientMetadataInput,
} from "@atproto/oauth-client-node";
import type { NewsletterDB } from "@/lib/newsletter/types";
import {
  cookie,
  type OwnerEnv,
  ownerDid,
  PUBLISHER_ORIGIN,
  randomToken,
  readCookie,
  signInOrigin,
  startSession,
} from "./auth";
import { hashToken } from "./server";

export const SIGN_IN_COOKIE = "publisher-sign-in";
const SIGN_IN_LIFETIME = 10 * 60_000;

/** Why a sign-in ended without one; the composer has a line for each. */
export type SignInProblem = "cancelled" | "denied" | "expired" | "failed";

/**
 * The owner's sign-in is an OAuth client of its own, apart from the laptop publisher's (oauth-client.json). An account's
 * host keeps grants by client, so signing in here can't end the one the laptop posts with. It asks who the account is
 * and nothing more.
 */
export const signInClientMetadata = {
  client_id: `${PUBLISHER_ORIGIN}/sign-in-oauth-client-metadata.json`,
  client_name: "kualta / post",
  client_uri: PUBLISHER_ORIGIN,
  redirect_uris: [`${PUBLISHER_ORIGIN}/auth/owner`],
  scope: "atproto",
  grant_types: ["authorization_code"],
  response_types: ["code"],
  application_type: "web",
  token_endpoint_auth_method: "none",
  dpop_bound_access_tokens: true,
} satisfies OAuthClientMetadataInput;

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** What tests and a local AT Protocol network stand in for. */
export interface SignInNetwork {
  fetch?: Fetch;
  plcDirectoryUrl?: string;
  allowHttp?: boolean;
}

/** The local network a development server's PUBLISHER_PLC_URL names; the real one everywhere else. */
export function signInNetwork(env: { PUBLISHER_PLC_URL?: string }): SignInNetwork {
  const plcDirectoryUrl = import.meta.env.DEV ? env.PUBLISHER_PLC_URL : undefined;
  return plcDirectoryUrl ? { plcDirectoryUrl, allowHttp: true } : {};
}

/** `fetch` that refuses redirects itself, since this Worker's runtime has no `redirect: "error"`. */
function refusingRedirects(send: Fetch): typeof globalThis.fetch {
  const checked: Fetch = async (input, init) => {
    const response = await send(new Request(input, { ...init, redirect: "manual" }));
    if (response.status >= 300 && response.status < 400) throw new TypeError("Unexpected redirect");
    return response;
  };
  // Bun's types, which the tests bring, give fetch a `preconnect` that nothing here calls.
  return checked as typeof globalThis.fetch;
}

/**
 * Looks an account up by its DID in the PLC directory. The OAuth client's own resolver sets `redirect: "error"`, which
 * this Worker's runtime throws on. The handle only fills in the host's sign-in form, so nothing checks it.
 */
function accountDirectory(send: Fetch, plcDirectoryUrl = "https://plc.directory") {
  return {
    async resolve(did: string, options?: { signal?: AbortSignal }) {
      assertDidPlc(did);
      const response = await send(new URL(`/${encodeURIComponent(did)}`, plcDirectoryUrl), { signal: options?.signal });
      if (!response.ok) throw new Error(`The PLC directory answered ${response.status}`);
      const didDoc = didDocumentValidator.parse(await response.json());
      if (didDoc.id !== did) throw new Error("The PLC directory answered for another account");
      const handle = didDoc.alsoKnownAs?.find((name) => name.startsWith("at://"))?.slice("at://".length);
      return { did, didDoc: { ...didDoc, id: did }, handle: handle ?? "handle.invalid" };
    },
  };
}

/** A client for one browser's sign-in. Its sessions live only as long as it does: nothing here acts for the account. */
function signInClient(origin: string, db: NewsletterDB, browserHash: string, network: SignInNetwork) {
  const sessions = new Map<string, NodeSavedSession>();
  const fetch = refusingRedirects(network.fetch ?? globalThis.fetch);
  return new NodeOAuthClient({
    fetch,
    allowHttp: network.allowHttp,
    identityResolver: accountDirectory(fetch, network.plcDirectoryUrl),
    // Never asked, but without one the client makes its own, which only Node can run.
    handleResolver: { resolve: async () => null },
    clientMetadata:
      origin === PUBLISHER_ORIGIN
        ? signInClientMetadata
        : buildAtprotoLoopbackClientMetadata({
            scope: "atproto",
            redirect_uris: [`${origin as `http://127.0.0.1:${string}`}/auth/owner`],
          }),
    requestLock: async (_name, work) => work(),
    stateStore: {
      async set(state: string, value: NodeSavedState) {
        await db
          .prepare("INSERT INTO publisher_sign_ins (state, browser_hash, value, expires_at) VALUES (?, ?, ?, ?)")
          .bind(state, browserHash, JSON.stringify(value), Date.now() + SIGN_IN_LIFETIME)
          .run();
      },
      // Read by removing it, so two answers with one state can't both use it.
      async get(state: string) {
        const row = await db
          .prepare(
            "DELETE FROM publisher_sign_ins WHERE state = ? AND browser_hash = ? AND expires_at > ? RETURNING value",
          )
          .bind(state, browserHash, Date.now())
          .first<{ value: string }>();
        return row ? (JSON.parse(row.value) as NodeSavedState) : undefined;
      },
      async del() {},
    },
    sessionStore: {
      get: async (did: string) => sessions.get(did),
      set: async (did: string, session: NodeSavedSession) => void sessions.set(did, session),
      del: async (did: string) => void sessions.delete(did),
    },
  });
}

function configuration(request: Request, env: OwnerEnv, development?: boolean) {
  const origin = signInOrigin(new URL(request.url), development);
  const did = ownerDid(env);
  const db = env.NEWSLETTER_DB;
  return origin && did && db ? { origin, did, db } : undefined;
}

/** The page a sign-in began on, without what an earlier one left there; the publisher's own when it's anywhere else. */
function pageToReturnTo(returnTo: unknown, origin: string): URL {
  const page = typeof returnTo === "string" && URL.canParse(returnTo, origin) ? new URL(returnTo, origin) : undefined;
  if (page?.origin !== origin) return new URL(origin);
  page.searchParams.delete("signin");
  return page;
}

/**
 * Begins the owner's sign-in: the page of the account's host to open, and the cookie that ties its answer to this
 * browser. Undefined when the publisher has no owner or storage, or isn't at its own address.
 */
export async function beginSignIn(
  request: Request,
  env: OwnerEnv,
  returnTo: unknown,
  network: SignInNetwork = {},
  development?: boolean,
): Promise<{ url: string; setCookie: string } | undefined> {
  const site = configuration(request, env, development);
  if (!site) return;
  const back = pageToReturnTo(returnTo, site.origin);
  await site.db.prepare("DELETE FROM publisher_sign_ins WHERE expires_at <= ?").bind(Date.now()).run();
  const browser = randomToken();
  const client = signInClient(site.origin, site.db, await hashToken(browser), network);
  const url = await client.authorize(site.did, { state: back.href, signal: AbortSignal.timeout(15_000) });
  return { url: url.href, setCookie: cookie(request, SIGN_IN_COOKIE, browser, SIGN_IN_LIFETIME) };
}

function problemOf(error: unknown): SignInProblem {
  if (!(error instanceof OAuthCallbackError)) return "failed";
  // Without a state there was no sign-in to answer: it ran out, was used, or began in another browser.
  if (!error.state) return "expired";
  return error.params.get("error") === "access_denied" ? "cancelled" : "failed";
}

/** Takes the host's answer, and sends the browser back to where it signed in from: with a session, or with why not. */
export async function finishSignIn(
  request: Request,
  env: OwnerEnv,
  network: SignInNetwork = {},
  development?: boolean,
): Promise<Response> {
  const site = configuration(request, env, development);
  if (!site) return new Response("Sign-in isn't set up here.", { status: 503 });
  const headers = new Headers({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  headers.append("Set-Cookie", cookie(request, SIGN_IN_COOKIE));
  let back = new URL(site.origin);
  let problem: SignInProblem | undefined;
  try {
    const browser = readCookie(request, SIGN_IN_COOKIE) ?? "";
    const client = signInClient(site.origin, site.db, await hashToken(browser), network);
    const { session, state } = await client.callback(new URL(request.url).searchParams);
    back = new URL(state ?? site.origin);
    // The account is known now, so its host can forget this grant. It ends by itself if the host can't be told.
    await session.signOut().catch(() => {});
    if (session.did === site.did) headers.append("Set-Cookie", await startSession(request, site.db, site.did));
    else problem = "denied";
  } catch (error) {
    if (error instanceof OAuthCallbackError && error.state) back = new URL(error.state);
    problem = problemOf(error);
    // Never the error itself: a callback's carries the address it was sent, with its code.
    if (problem === "failed") console.error("Owner sign-in failed:", error instanceof Error ? error.message : "unknown");
  }
  if (problem) back.searchParams.set("signin", problem);
  headers.set("Location", back.href);
  return new Response(null, { status: 303, headers });
}
