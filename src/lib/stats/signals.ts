// What a visit says about who made it: the browser and device from its user agent, whether it came from a cloud
// network, and, from those and what the page saw it do, whether it was a person.

export type Verdict = "person" | "unsure" | "bot";
export const verdicts: Verdict[] = ["person", "unsure", "bot"];

export interface Agent {
  browser: string | null;
  os: string | null;
  device: "phone" | "tablet" | "desktop" | null;
  /** The crawler or tool the user agent names, when it names one. */
  bot: string | null;
}

/** Crawlers and link previews that say who they are, by the name the dashboard shows. */
const NAMED_BOTS: [RegExp, string][] = [
  [/googlebot|google-inspectiontool|googleother|google-extended|adsbot-google|mediapartners-google/i, "Google"],
  [/bingbot|bingpreview|msnbot/i, "Bing"],
  [/applebot/i, "Apple"],
  [/gptbot|chatgpt-user|oai-searchbot/i, "OpenAI"],
  [/claudebot|claude-user|claude-searchbot|anthropic-ai/i, "Anthropic"],
  [/perplexitybot|perplexity-user/i, "Perplexity"],
  [/bytespider|tiktokspider/i, "ByteDance"],
  [/meta-externalagent|meta-externalfetcher|facebookexternalhit|facebookcatalog/i, "Meta"],
  [/amazonbot/i, "Amazon"],
  [/yandex/i, "Yandex"],
  [/baiduspider/i, "Baidu"],
  [/duckduckbot|duckassistbot/i, "DuckDuckGo"],
  [/petalbot/i, "Petal"],
  [/ahrefs/i, "Ahrefs"],
  [/semrush/i, "Semrush"],
  [/mj12bot/i, "Majestic"],
  [/dotbot/i, "Moz"],
  [/ccbot/i, "Common Crawl"],
  [/twitterbot/i, "X"],
  [/discordbot/i, "Discord"],
  [/slackbot|slack-imgproxy/i, "Slack"],
  [/telegrambot/i, "Telegram"],
  [/whatsapp/i, "WhatsApp"],
  [/linkedinbot/i, "LinkedIn"],
  [/bluesky|cardyb/i, "Bluesky"],
  [/headlesschrome/i, "Headless Chrome"],
  [/lighthouse|chrome-lighthouse|pagespeed/i, "Lighthouse"],
  [/phantomjs/i, "PhantomJS"],
];
/** Anything else that calls itself a bot or a crawler, or is a script rather than a browser. */
const GENERIC_BOT =
  /(?<!cu)bot\b|bot\/|crawl|spider|scrape|slurp|preview|monitor|uptime|pingdom|headless|python|curl|wget|httpclient|okhttp|go-http|node-fetch|axios|undici|java\/|libwww|httpx|aiohttp|scrapy|selenium|puppeteer|playwright/i;

/** Reads a user agent the way the dashboard describes a visitor: "Safari", "iOS", "phone". */
export function readAgent(userAgent: string | null): Agent {
  const ua = userAgent?.trim() ?? "";
  if (!ua) return { browser: null, os: null, device: null, bot: "No user agent" };
  const named = NAMED_BOTS.find(([pattern]) => pattern.test(ua));
  const generic = named ? null : ua.match(GENERIC_BOT);
  // "Mozilla/5.0" and nothing a browser would add after it is a script dressed as one
  const bare = !named && !generic && !/\(/.test(ua) ? "Script" : null;
  const bot = named?.[1] ?? (generic ? botName(ua, generic[0]) : bare);
  return { browser: browserOf(ua), os: osOf(ua), device: deviceOf(ua), bot };
}

/** The product token the match sits in, such as "SomeCrawler/2.1" → "SomeCrawler". */
function botName(ua: string, matched: string): string {
  const token = ua.split(/[\s;()]+/).find((part) => part.toLowerCase().includes(matched.toLowerCase()));
  const name = token
    ?.split("/")[0]
    .replace(/[^A-Za-z0-9 ._+-]/g, "")
    .slice(0, 40);
  return name || "Crawler";
}

function browserOf(ua: string): string | null {
  // in-app browsers first: they carry Safari's or Chrome's token too, and where someone tapped the link matters
  if (/Instagram/i.test(ua)) return "Instagram";
  if (/Barcelona/i.test(ua)) return "Threads";
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return "Facebook";
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return "TikTok";
  if (/LinkedInApp/i.test(ua)) return "LinkedIn";
  if (/Snapchat/i.test(ua)) return "Snapchat";
  if (/Line\//.test(ua)) return "LINE";
  if (/MicroMessenger/i.test(ua)) return "WeChat";
  if (/discord/i.test(ua)) return "Discord";
  if (/Edg(e|A|iOS)?\//.test(ua)) return "Edge";
  if (/OPR\/|Opera/.test(ua)) return "Opera";
  if (/YaBrowser/.test(ua)) return "Yandex";
  if (/SamsungBrowser/.test(ua)) return "Samsung Internet";
  if (/Firefox|FxiOS/.test(ua)) return "Firefox";
  if (/DuckDuckGo/.test(ua)) return "DuckDuckGo";
  if (/Brave/.test(ua)) return "Brave";
  if (/Chrome|CriOS|Chromium/.test(ua)) return "Chrome";
  if (/Safari/.test(ua) && /Version\//.test(ua)) return "Safari";
  if (/AppleWebKit/.test(ua) && /iPhone|iPad|iPod/.test(ua)) return "Safari";
  return null;
}

function osOf(ua: string): string | null {
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
  if (/Android/.test(ua)) return "Android";
  if (/CrOS/.test(ua)) return "ChromeOS";
  if (/Mac OS X|Macintosh/.test(ua)) return "macOS";
  if (/Windows/.test(ua)) return "Windows";
  if (/Linux|X11/.test(ua)) return "Linux";
  return null;
}

function deviceOf(ua: string): Agent["device"] {
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) return "tablet";
  if (/Mobi|iPhone|iPod/.test(ua)) return "phone";
  if (/Windows|Macintosh|X11|CrOS|Linux/.test(ua)) return "desktop";
  return null;
}

/**
 * Networks that host servers rather than people. Apple's, Cloudflare's, Akamai's and Fastly's are left out: iCloud
 * Private Relay and WARP send real people's browsing through them.
 */
const CLOUD_ASNS = new Set([
  16509,
  14618,
  8987, // Amazon
  15169,
  396982,
  19527, // Google
  8075,
  8068, // Microsoft
  14061, // DigitalOcean
  24940,
  213230,
  212317, // Hetzner
  16276, // OVH
  63949, // Linode
  20473, // Vultr
  31898, // Oracle
  45102,
  37963, // Alibaba
  132203,
  45090, // Tencent
  12876, // Scaleway
  51167, // Contabo
  60781,
  28753, // Leaseweb
  47583, // Hostinger
  8560, // IONOS
  9009, // M247
  60068, // Datacamp
  40676, // Psychz
  8100, // QuadraNet
  36352, // ColoCrossing
  396356, // Latitude.sh
  14956, // RouterHosting
  210644, // Aeza
  212238, // Datacamp
  62240, // Clouvider
  55286, // Server Mania
  136907, // Huawei Cloud
]);
const PRIVACY_RELAYS = new Set([13335, 36183, 20940, 54113, 714, 6185]);
const CLOUD_NAME =
  /hosting|datacenter|data center|dedicated|colocation|\bvps\b|\bservers?\b|amazon|google cloud|microsoft|digitalocean|hetzner|\bovh|linode|vultr|choopa|oracle|alibaba|tencent|scaleway|contabo|leaseweb/i;

/** Whether the network a request came from is a cloud or a hosting company's, from its ASN and its name. */
export function isCloudNetwork(asn: number | null, organization: string | null): boolean {
  if (asn !== null && PRIVACY_RELAYS.has(asn)) return false;
  if (asn !== null && CLOUD_ASNS.has(asn)) return true;
  return Boolean(organization && CLOUD_NAME.test(organization));
}

export interface Evidence {
  /** The crawler, tool or automation the visit gave itself away as, if any. */
  bot: string | null;
  /** It came from a cloud or hosting network. */
  cloud: boolean;
  /** It clicked, tapped, typed or moved a mouse on a page, which a person always does and a crawler never does. */
  interacted: boolean;
}

/**
 * Whether a visitor is a person. A bot that names itself or drives the browser by automation is a bot whatever else it
 * does. Otherwise a visitor who touched the page is a person, even from a cloud network, which is where VPNs come out;
 * one who never did is a bot from a cloud network and unsure from anywhere else, where it could be someone who looked
 * and left.
 */
export function classify(evidence: Evidence): { verdict: Verdict; reason: string | null } {
  if (evidence.bot) return { verdict: "bot", reason: evidence.bot };
  if (evidence.interacted) return { verdict: "person", reason: evidence.cloud ? "VPN or cloud network" : null };
  if (evidence.cloud) return { verdict: "bot", reason: "Cloud network, never interacted" };
  return { verdict: "unsure", reason: "Never interacted" };
}
