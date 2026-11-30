import { expect, test } from "bun:test";
import { classify, isCloudNetwork, readAgent } from "./signals";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const MAC_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const INSTAGRAM =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 Instagram 357.0.0.25.101 (iPhone15,3; iOS 18_1; en_US; en; scale=3.00; 1290x2796; 661536720)";
const PIXEL =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

test("reads browsers, systems and devices", () => {
  expect(readAgent(IPHONE)).toEqual({ browser: "Safari", os: "iOS", device: "phone", bot: null });
  expect(readAgent(MAC_CHROME)).toEqual({ browser: "Chrome", os: "macOS", device: "desktop", bot: null });
  expect(readAgent(INSTAGRAM)).toMatchObject({ browser: "Instagram", os: "iOS", device: "phone", bot: null });
  expect(readAgent(PIXEL)).toEqual({ browser: "Chrome", os: "Android", device: "phone", bot: null });
});

test("names the crawlers that say who they are", () => {
  expect(readAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)").bot).toBe("Google");
  expect(readAgent("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2)").bot).toBe("OpenAI");
  expect(readAgent(MAC_CHROME.replace("Chrome/", "HeadlessChrome/")).bot).toBe("Headless Chrome");
  expect(readAgent("Mozilla/5.0 (compatible; SomeCrawler/2.1)").bot).toBe("SomeCrawler");
  expect(readAgent("python-requests/2.32").bot).toBe("python-requests");
  expect(readAgent("Mozilla/5.0").bot).toBe("Script");
  expect(readAgent("").bot).toBe("No user agent");
  // a phone brand is not a bot
  expect(
    readAgent("Mozilla/5.0 (Linux; Android 10; Cubot P50) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36").bot,
  ).toBeNull();
});

test("tells cloud networks from people's, keeping privacy relays on the people's side", () => {
  expect(isCloudNetwork(16509, "Amazon.com, Inc.")).toBe(true);
  expect(isCloudNetwork(99999, "Example Hosting Ltd")).toBe(true);
  expect(isCloudNetwork(7922, "Comcast Cable Communications, LLC")).toBe(false);
  expect(isCloudNetwork(36183, "Akamai Technologies, Inc.")).toBe(false);
  expect(isCloudNetwork(13335, "Cloudflare, Inc.")).toBe(false);
  expect(isCloudNetwork(null, null)).toBe(false);
});

test("a visitor is a person once they touch the page, unless they gave themselves away", () => {
  expect(classify({ bot: null, cloud: false, interacted: true })).toEqual({ verdict: "person", reason: null });
  expect(classify({ bot: null, cloud: true, interacted: true })).toEqual({
    verdict: "person",
    reason: "VPN or cloud network",
  });
  expect(classify({ bot: null, cloud: false, interacted: false })).toEqual({
    verdict: "unsure",
    reason: "Never interacted",
  });
  expect(classify({ bot: null, cloud: true, interacted: false }).verdict).toBe("bot");
  expect(classify({ bot: "Google", cloud: false, interacted: true })).toEqual({ verdict: "bot", reason: "Google" });
});
