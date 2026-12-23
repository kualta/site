const api = "https://api.plyr.fm/xrpc/fm.plyr.unspecced";

/** Wait until plyr.fm has indexed each published version, then check that it serves the site's cover. */
export async function verifyIndexed(
  published,
  {
    fetcher = fetch,
    log = console.log,
    attempts = 12,
    wait = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = {},
) {
  async function query(method, params) {
    const response = await fetcher(`${api}.${method}?${new URLSearchParams(params)}`, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`plyr.fm ${method}: HTTP ${response.status}`);
    return response.json();
  }
  async function servesCover(url, artwork) {
    if (!url || new URL(url).protocol !== "https:") return false;
    const response = await fetcher(url, { signal: AbortSignal.timeout(60_000) });
    return response.ok && Buffer.from(await response.arrayBuffer()).equals(artwork);
  }
  async function poll(check) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt) await wait(5_000);
      const result = await check();
      if (result) return result;
    }
  }
  async function verify({ slug, uri, cid, artwork }) {
    const indexed = await poll(async () => {
      const { status, reason } = await query("awaitRecord", { uri, cid, timeoutMs: "5000" });
      if (status === "rejected") throw new Error(`plyr.fm rejected ${slug}: ${reason ?? "no reason given"}`);
      return status === "indexed";
    });
    if (!indexed) throw new Error(`Music not indexed by plyr.fm: ${slug}`);
    // By URI: moderators can hide a track from its artist's list while its own page stays up.
    const track = await poll(async () => {
      const current = await query("getTrack", { uri });
      return (await servesCover(current.media?.artwork?.url, artwork)) && current;
    });
    if (!track) throw new Error(`Indexed artwork differs: ${slug}`);
    const hidden = track.moderation?.override === "exclude" ? " (hidden from discovery by plyr.fm's moderators)" : "";
    log(`Verified on plyr.fm ${slug}${hidden}`);
  }
  await Promise.all(published.map(verify));
}
