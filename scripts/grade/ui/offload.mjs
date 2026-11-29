// The offload in the app's status line, short. It's run from the composer's Footage tab (post.kualta.dev/footage, at
// This Mac): each switch's Start, Pause and Stop now, the shoot days kept on this Mac, and when the card is cleared. The
// line links there.
const LANES = ["copy", "send"];

const clips = (count) => `${count} clip${count === 1 ? "" : "s"}`;
function timeLeft(seconds) {
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min left`;
  return `${(seconds / 3600).toFixed(1)} h left`;
}
const passedOver = (o) => LANES.flatMap((lane) => o[lane]?.skipped ?? []);

/** How far the offload has moved clips: when it changes, the days they left are read again. */
export function offloadMoves(o) {
  if (!o) return "";
  return [o.running, ...LANES.map((lane) => o[lane]?.done), ...Object.values(o.freed ?? {})].join("/");
}

/** What Mac → Cloudflare has to send while it's on, and how much of it is sent. */
function sending(o) {
  return o.send?.on ? { bytes: o.send.bytes, sent: o.sentBytes } : { bytes: 0, sent: 0 };
}

/** How much of what the offload sends is sent, a share of 1; null with nothing to send. */
export function offloadShare(o) {
  if (!o?.running) return null;
  const { bytes, sent } = sending(o);
  return bytes > 0 ? Math.min(1, sent / bytes) : null;
}

/** Why the offload isn't moving, in a word or two. */
function heldText({ mode, waiting }) {
  if (mode !== "on") return "stopping";
  if (waiting.for === "page" || waiting.for === "owner") return "paused";
  if (waiting.for === "camera") return "waiting for the camera";
  if (waiting.for === "network") return "can't reach the cloud";
  if (waiting.for === "room") return "waiting for room";
  if (waiting.for === "cloudflare") return "waiting for the cloud";
  return "waiting";
}

/**
 * The offload in the status line, short: how many clips are through of how many, and how long is left or what holds it
 * (the Footage tab has the rest). Mac → Cloudflare's clips while it's on, else the card's. After a run, what went wrong.
 */
export function offloadLine(o) {
  if (!o) return "";
  if (!o.running) {
    const passed = passedOver(o);
    if (o.error) return `Offload stopped: ${o.error}`;
    if (passed.length) return `Offload: ${clips(passed.length)} passed over, ${passed[0].name}: ${passed[0].why}`;
    return o.transcripts?.error ? `Transcripts not sent: ${o.transcripts.error}` : "";
  }
  const lane = o.send?.on ? o.send : o.copy;
  let after = "";
  if (lane.mode !== "on" || lane.waiting) after = ` · ${heldText(lane)}`;
  else if (lane === o.send && o.speed) {
    const { bytes, sent } = sending(o);
    after = ` · ${timeLeft((bytes - sent) / o.speed)}`;
  }
  // Kept awake while it works (#357): said, so a Mac that won't sleep isn't a mystery.
  const awake = o.keepingAwake ? " · keeping this Mac awake" : "";
  return `Offloading ${lane.done} / ${lane.total}${after}${awake}`;
}
