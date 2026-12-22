const PROFILE_URL = "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=kualta.dev";

/** Keeps only what the links screen shows, and only an avatar served from Bluesky's own CDN. */
export function parseBlueskyProfile(value) {
  const avatar = typeof value?.avatar === "string" ? value.avatar : "";
  const description = typeof value?.description === "string" ? value.description.trim() : "";
  return {
    avatar: avatar.startsWith("https://cdn.bsky.app/") ? avatar : undefined,
    description: description || undefined,
  };
}

/**
 * Read once while the site is built. A slow or failed AppView costs the screen
 * its avatar and bio, never the build.
 */
export async function loadBlueskyProfile(fetcher = fetch, timeoutMs = 5_000) {
  try {
    const response = await fetcher(PROFILE_URL, { signal: AbortSignal.timeout(timeoutMs) });
    return response.ok ? parseBlueskyProfile(await response.json()) : {};
  } catch {
    return {};
  }
}
