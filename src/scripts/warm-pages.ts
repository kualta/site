import { onward, roomAround, roomAt, WAYS } from "@/lib/site-map";

/** A page asked for before it is opened, so that opening it doesn't wait for the network. */
interface Warm {
  at: number;
  html: Promise<string | undefined>;
  /** the way back is as it was left, however long that takes */
  kept?: boolean;
}

/** long enough to read a card and decide, short enough that a live page isn't an old one */
const KEEP_MS = 5 * 60_000;
const KEEP_LIVE_MS = 20_000;
/** built with the site, so they are the same until the next deploy */
const BUILT = /^\/(?:posts\/|music\/|kaomoji|gallery|join)/;

const warm = new Map<string, Warm>();

function pathOf(href: string): string {
  return new URL(href, location.href).pathname.replace(/(.)\/$/, "$1");
}

function isFresh(path: string, { at, kept }: Warm): boolean {
  return kept || performance.now() - at < (BUILT.test(path) ? KEEP_MS : KEEP_LIVE_MS);
}

async function fetchPage(href: string): Promise<string | undefined> {
  try {
    const response = await fetch(href, { headers: { accept: "text/html" } });
    // a page that moved is the router's to follow
    return response.ok && !response.redirected ? await response.text() : undefined;
  } catch {
    return undefined;
  }
}

export function parsePage(html: string): Document {
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const element of page.querySelectorAll("noscript")) element.remove();
  return page;
}

/** Styles the page on screen doesn't have, loaded before the swap so that the next one never shows without them. */
export async function loadStyles(page: Document): Promise<void> {
  const missing = [...page.querySelectorAll<HTMLLinkElement>('head link[rel="stylesheet"]')]
    .map((link) => link.getAttribute("href"))
    .filter((href) => href && !document.querySelector(`link[rel="stylesheet"][href="${CSS.escape(href)}"]`));
  await Promise.all(
    missing.map(
      (href) =>
        new Promise((done) => {
          const preload = Object.assign(document.createElement("link"), { rel: "preload", as: "style", href });
          preload.onload = preload.onerror = done;
          document.head.append(preload);
        }),
    ),
  );
}

/** Fetches a page along with its styles and the picture it opens with. */
export function warmPage(href: string): void {
  const path = pathOf(href);
  const known = warm.get(path);
  if (path === pathOf(location.href) || (known && isFresh(path, known))) return;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;
  const html = fetchPage(path);
  warm.set(path, { at: performance.now(), html });
  void html.then((text) => {
    if (!text) {
      warm.delete(path);
      return;
    }
    const page = parsePage(text);
    void loadStyles(page);
    const picture = page.querySelector<HTMLImageElement>('main img[loading="eager"]')?.getAttribute("src");
    if (picture) new Image().src = picture;
  });
}

/** Holds on to a page that will be gone back to, until it is let go. */
export function keepPage(href: string): void {
  warmPage(href);
  const page = warm.get(pathOf(href));
  if (page) page.kept = true;
}

export function letGo(href: string): void {
  warm.delete(pathOf(href));
}

/** Fetches the pages one step away that are built with the site; the live ones wait for a sign they are wanted. */
export function warmAround(path: string): void {
  for (const way of WAYS) {
    const next = onward(path, way);
    if (next && BUILT.test(next.path)) warmPage(next.path);
  }
}

export function warmedPage(url: URL): Promise<string | undefined> | undefined {
  if (url.search) return undefined;
  const path = pathOf(url.href);
  const known = warm.get(path);
  return known && isFresh(path, known) ? known.html : undefined;
}

/** Pointing at a link to another page on the map, or reaching it with the keyboard, is reason enough to fetch it. */
function warmLink({ target }: Event): void {
  const link = target instanceof Element && target.closest<HTMLAnchorElement>("a[href]");
  if (!link || link.target || link.origin !== location.origin || link.search || link.hash) return;
  const room = roomAt(link.pathname);
  // the home page already holds these
  const isOpen = room?.home && !roomAround(link.pathname) && document.querySelector("[data-screens]");
  if (!room || isOpen) return;
  warmPage(link.href);
}

for (const type of ["pointerover", "pointerdown", "focusin"])
  document.addEventListener(type, warmLink, { passive: true });
