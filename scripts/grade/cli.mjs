#!/usr/bin/env node
// bun run grade <command>: the offload from the terminal, as the composer's Footage tab runs it (This Mac's switches,
// and the Keep or Offload on each shoot day's heading), and Bring to Mac, for the owner and for agents working on films. It asks the
// grade app running on this Mac (GRADE_URL, else http://127.0.0.1:GRADE_PORT, 4777), so a change made here shows in the
// tab like any other: the app's report carries the switches and the kept days. With no command it starts the app.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { macReport } from "./report.mjs";

export const GRADE_URL = process.env.GRADE_URL || `http://127.0.0.1:${process.env.GRADE_PORT || 4777}`;
const RESTART = "launchctl kickstart -k gui/$(id -u)/dev.kualta.grade";

const USAGE = `bun run grade [command]

  (none)                          start the grade app and open it (on the laptop it's always running already)
  status                          each switch, the room on this Mac, the card, and each shoot day: its clips on
                                  this Mac and the card, and whether it's kept here or set to offload
  keep <day>...                   keep these shoot days on this Mac: Mac → Cloud doesn't send them
  offload <day>...                offload these days, with their clips kept by name (those brought back from
                                  Cloudflare): Mac → Cloud sends each, and it leaves this Mac once it's safe there
  start camera|cloud|both         start Camera → Mac, Mac → Cloud or both, as the Footage tab's Start does
  stop camera|cloud|both [--now]  pause them once the clips in flight are done, as its Pause does; --now cuts those
  wait camera|cloud|both          wait until they're done, saying how far they've got; exits 1 if one failed, was
                                  paused or passed clips over
  bring <clip|day>...             bring clips back from Cloudflare to this Mac (Movies/Original), as Bring to Mac
                                  does, and wait till they've landed: a clip by its file name, or a day for each of
                                  its clips not here. Each is kept here by name till its day is offloaded again;
                                  exits 1 if one didn't come

<day> is 2026-11-23, or 23 Nov. <clip> is DJI_20261118153608_0315_D.MP4, with or without its extension. The grade app is asked at ${GRADE_URL}.`;

/** What each word names of the switches, and what the Footage tab calls them. */
const LANES = { camera: ["copy"], cloud: ["send"], both: ["copy", "send"] };
export const NAMES = { copy: "Camera → Mac", send: "Mac → Cloud" };
const WIDTH = Math.max(...Object.values(NAMES).map((name) => name.length)) + 2;
/** A switch's states (report.mjs) while it's on, whatever it's doing. */
const ON = ["running", "paused", "waiting", "stopping"];

/** The grade app's offload API, as this asks it. A refusal throws the app's own words, with its status. */
export function gradeClient({ url = GRADE_URL, fetcher = fetch } = {}) {
  async function call(method, path, json) {
    let response;
    try {
      response = await fetcher(`${url}${path}`, {
        method,
        headers: json === undefined ? {} : { "Content-Type": "application/json", "X-Grade": "1" },
        body: json === undefined ? undefined : JSON.stringify(json),
      });
    } catch (error) {
      const why = error.cause?.code ?? error.message;
      throw new Error(
        `The grade app isn't answering at ${url} (${why}). It runs all the time on the laptop; restart it with: ${RESTART}`,
      );
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok)
      throw Object.assign(new Error(body.error ?? `The grade app answered ${response.status} to ${path}`), {
        status: response.status,
      });
    return body;
  }
  return {
    url,
    /** How the offload stands: `GET /api/offload`. */
    summary: () => call("GET", "/api/offload"),
    /** Turns switches on as the Footage tab's Start does: unattended, nothing to YouTube, the card cleared as chosen. */
    start: (lanes) => call("POST", "/api/offload", { lanes, unattended: true, youtube: false }),
    stop: (lanes, now) => call("POST", "/api/offload/stop", { lanes, now }),
    /** Where a clip is, `{ source, name }`: `camera:<day>`, `mac:<day>` or `cloud:<day>`; 404 when it's nowhere. */
    find: (clip) => call("GET", `/api/find?clip=${encodeURIComponent(clip)}`),
    /** Brings clips back from the archive, `{ names }` or `{ day }`, as Bring to Mac does; says how many it queued. */
    bring: (asked) => call("POST", "/api/bring", { what: "original", ...asked }),
    /** How Bring to Mac stands (bring.mjs's `state()`). */
    async bringing() {
      try {
        return await call("GET", "/api/bring");
      } catch (error) {
        if (error.status !== 404) throw error;
        throw new Error(`The grade app running is from before it could bring clips from here. Restart it: ${RESTART}`);
      }
    },
    /** Keeps days, offloads days and lets go of clips kept by name, the rest as it is (keep.mjs's `change`). */
    async change(change) {
      try {
        return await call("PATCH", "/api/offload/keep", change);
      } catch (error) {
        if (error.status !== 404) throw error;
        throw new Error(`The grade app running is from before it could change single days. Restart it: ${RESTART}`);
      }
    },
  };
}

// ---- days ----------------------------------------------------------------------------------------------------------

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const WEEKDAY = /^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?$/i;
const pad = (n) => String(n).padStart(2, "0");
const isoOf = (year, month, date) => `${year}-${pad(month)}-${pad(date)}`;
/** A month's number from its name or the start of it ("Nov", "november"), or 0. */
const monthOf = (word = "") => {
  const name = word.toLowerCase().replace(/\.$/, "");
  return name.length >= 3 ? MONTHS.findIndex((month) => month.startsWith(name)) + 1 : 0;
};
const isDate = (word = "") => /^\d{1,2}$/.test(word);
const real = (year, month, date) => {
  const day = new Date(Date.UTC(year, month - 1, date));
  return day.getUTCFullYear() === year && day.getUTCMonth() === month - 1 && day.getUTCDate() === date;
};
/** A command asked for wrongly: said with the usage, and ends 2. */
const misuse = (message) => Object.assign(new Error(message), { usage: true });
/** Today on this Mac, as a shoot day. */
export const today = (now = new Date()) => isoOf(now.getFullYear(), now.getMonth() + 1, now.getDate());

/**
 * The shoot days named, once each, in order: 2026-11-23, or 23 Nov or Nov 23, as the Footage tab writes them (a weekday
 * before, as in "Mon 23 Nov", and a year after may be given too). A day without its year is the latest of that date
 * this Mac lists (`listed`), else the latest that isn't after `on` (today).
 */
export function parseDays(args, { listed = [], on = today() } = {}) {
  const words = args
    .join(" ")
    .split(/[\s,]+/)
    .filter(Boolean);
  const days = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(word);
    if (iso) {
      const [year, month, date] = iso.slice(1).map(Number);
      if (!real(year, month, date)) throw new Error(`There's no day ${word}.`);
      days.push(word);
      continue;
    }
    if (WEEKDAY.test(word)) continue;
    let month;
    let date;
    if (isDate(word) && monthOf(words[i + 1])) [date, month] = [Number(word), monthOf(words[++i])];
    else if (monthOf(word) && isDate(words[i + 1])) [month, date] = [monthOf(word), Number(words[++i])];
    else throw new Error(`Which day is "${word}"? Give it as 2026-11-23 or 23 Nov.`);
    const year = /^\d{4}$/.test(words[i + 1] ?? "") ? Number(words[++i]) : yearOf(month, date, listed, on);
    if (!real(year, month, date)) throw new Error(`There's no ${date} ${MONTHS[month - 1]} ${year}.`);
    days.push(isoOf(year, month, date));
  }
  if (!days.length) throw misuse("Which days? Give them as 2026-11-23 or 23 Nov.");
  return [...new Set(days)].sort();
}
/** The year of a date given without one: the latest this Mac lists it in, else the latest that isn't after `on`. */
function yearOf(month, date, listed, on) {
  const same = listed.filter((day) => day.endsWith(`-${pad(month)}-${pad(date)}`)).sort();
  if (same.length) return Number(same.at(-1).slice(0, 4));
  const thisYear = Number(on.slice(0, 4));
  return isoOf(thisYear, month, date) > on ? thisYear - 1 : thisYear;
}

// ---- saying how things stand ----------------------------------------------------------------------------------------

const gb = (bytes) => `${(bytes / 1e9).toFixed(1)} GB`;
const clips = (count) => `${count} ${count === 1 ? "clip" : "clips"}`;
const weekday = (day) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })
    : "";
/** How long, roughly: 50 s, 25 min, 3.5 h, 2 days. */
function howLong(ms) {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (ms < 60 * 60_000) return `${Math.round(ms / 60_000)} min`;
  if (ms < 48 * 60 * 60_000) return `${(ms / 3_600_000).toFixed(1)} h`;
  return `${Math.round(ms / 86_400_000)} days`;
}
const percent = ({ sent, size }) => `${size ? Math.floor((sent / size) * 100) : 0}%`;

/** What a switch is waiting for, as the Footage tab says it. */
function waitingFor(waiting, now) {
  const until = waiting.until ? Date.parse(waiting.until) - now : null;
  const again = until > 0 ? `, tries again in ${howLong(until)}` : "";
  if (waiting.for === "camera") return `waiting for the camera${again}`;
  if (waiting.for === "network") return `can't reach the cloud${again} (${waiting.why})`;
  if (waiting.for === "cloudflare") return "keeping clips on the camera until the cloud has them";
  return `${waiting.why}${again}`;
}

/** How far a switch has got in its run: clips and bytes through, and for Mac → Cloud its speed and time left. */
function progress(name, raw, lane, run) {
  if (!raw?.total) return null;
  const through = name === "copy" ? raw.doneBytes + (raw.current?.sent ?? 0) : run.sentBytes;
  const parts = [`${raw.done} of ${clips(raw.total)}`, `${(through / 1e9).toFixed(1)} of ${gb(raw.bytes)}`];
  if (lane.speed) parts.push(`${(lane.speed / 1e6).toFixed(1)} MB/s`);
  if (lane.left !== null) parts.push(`${howLong(lane.left * 1000)} left`);
  return parts.join(" · ");
}

/** What's left for a switch to take, from the summary: the card's clips to copy, or this Mac's to send. */
function leftFor(name, summary) {
  if (name === "copy") {
    const { mounted, clips: count, bytes } = summary.camera;
    if (!mounted) return "card not plugged in";
    return count ? `${clips(count)} on the card to copy (${gb(bytes)})` : "nothing on the card to copy";
  }
  const { clips: count, bytes, sent } = summary.mac;
  const toSend = count ? `${clips(count)} to send (${gb(bytes)})` : "nothing to send";
  return sent ? `${toSend}; ${sent} already in the cloud, to remove from this Mac` : toSend;
}

/**
 * A switch in a line, and any more it has to say beneath: on or off, then what it's doing and how far it's got, or how
 * its last run ended and what's left for it.
 */
export function laneLines(name, summary, now = Date.now()) {
  const report = macReport(summary, { now });
  const lane = report.lanes[name];
  const run = summary.run;
  const raw = run?.[name];
  const done = progress(name, raw, lane, run);
  let says;
  if (lane.state === "running") says = ["on", done ?? "looking for clips"];
  else if (lane.state === "waiting") says = ["on", waitingFor(lane.waiting, now), done];
  else if (lane.state === "paused")
    says = ["on", lane.waiting?.for === "owner" ? "held by Pause all" : "held until a Grade page is open", done];
  else if (lane.state === "stopping")
    says = [
      "on",
      raw.mode === "stopping" ? "stopping now" : `pausing after the ${name === "copy" ? "clip" : "clips"} in flight`,
    ];
  else if (lane.state === "failed") says = ["off", `failed: ${lane.error}`];
  else says = ["off", { done: "done", stopped: "paused" }[lane.state], leftFor(name, summary)];
  const lines = [`${NAMES[name].padEnd(WIDTH)}${says.filter(Boolean).join(" · ")}`];
  const verb = name === "copy" ? "copying" : "sending";
  if (lane.current.length && ON.includes(lane.state))
    lines.push(
      `${"".padEnd(WIDTH)}${verb} ${lane.current.map((clip) => `${clip.name} (${percent(clip)})`).join(", ")}`,
    );
  for (const { name: clip, why } of report.skipped.filter((one) => one.lane === name))
    lines.push(`${"".padEnd(WIDTH)}passed over ${clip}: ${why}`);
  return lines;
}

/** A shoot day in a line: its date, whether it's kept on this Mac or offloaded, and its clips here and on the card. */
export function dayLine(day) {
  const where = [];
  if (day.clips) where.push(`${clips(day.clips)} on this Mac (${gb(day.bytes)})`);
  if (day.camera.clips)
    where.push(`${day.clips ? day.camera.clips : clips(day.camera.clips)} on the card (${gb(day.camera.bytes)})`);
  if (day.keptClips.length) where.push(`${day.keptClips.length} kept by name`);
  if (!where.length) where.push("nothing here yet");
  const date = day.day ? `${day.day} ${weekday(day.day)}` : "no known day  ";
  return `${date}  ${(day.kept ? "kept" : "offload").padEnd(7)}  ${where.join(", ")}`;
}

/** What `status` says. */
export function statusLines(summary, now = Date.now()) {
  const lines = [...laneLines("copy", summary, now), ...laneLines("send", summary, now)];
  const { room, camera, clearCardAfter, transcripts } = summary;
  lines.push(`${"This Mac".padEnd(WIDTH)}${gb(room.free)} free, ${gb(room.keepFree)} of it kept free`);
  const cleared = clearCardAfter === "sent" ? "in the cloud" : "on this Mac";
  lines.push(
    `${"Card".padEnd(WIDTH)}${
      camera.mounted ? "plugged in" : "not plugged in"
    } · each clip cleared from it once ${cleared}`,
  );
  const waiting = transcripts.waiting + (transcripts.current ? 1 : 0);
  const words = [
    waiting && `${waiting} waiting`,
    transcripts.failed && `${transcripts.failed} failed`,
    transcripts.toSend && `${transcripts.toSend} to send`,
  ];
  if (words.some(Boolean)) lines.push(`${"Transcripts".padEnd(WIDTH)}${words.filter(Boolean).join(", ")}`);
  lines.push("Shoot days (kept stays on this Mac; offload goes to the cloud)");
  if (!summary.days.length) lines.push("  none on this Mac or the card");
  for (const day of summary.days) lines.push(`  ${dayLine(day)}`);
  return lines;
}

// ---- Bring to Mac ------------------------------------------------------------------------------------------------------

/** A word that names a clip, not a day: DJI_…_0315_D, IMG_4857.MOV. */
const isClip = (word) => /_|\.[a-z0-9]{2,4}$/i.test(word);

/** How far Bring to Mac has got: clips and bytes through, its speed and the time left, and the clip coming. */
export function bringLines(state) {
  const through = state.landed + state.skipped + state.failed.length;
  const parts = [`${through} of ${clips(state.total)}`, `${(state.gotBytes / 1e9).toFixed(1)} of ${gb(state.bytes)}`];
  if (state.speed) {
    parts.push(`${(state.speed / 1e6).toFixed(1)} MB/s`);
    parts.push(`${howLong(((state.bytes - state.gotBytes) / state.speed) * 1000)} left`);
  }
  if (state.paused) parts.push("held by Pause all");
  const lines = [`${"Bring to Mac".padEnd(WIDTH)}${parts.join(" · ")}`];
  const { current } = state;
  if (current)
    lines.push(`${"".padEnd(WIDTH)}bringing ${current.name} (${percent({ sent: current.got, size: current.size })})`);
  return lines;
}

/**
 * Brings the clips named, and each clip of the days named that isn't here, back from the archive, as Bring to Mac does,
 * then waits for the run, saying each clip through and every `beat` besides. Says 0 once every clip came, else 1.
 */
async function bringClips(words, { grade, out, on, every, beat, now = Date.now }) {
  if (!words.length) throw misuse("Which clips? Name them, or their day.");
  const dayWords = words.filter((word) => !isClip(word));
  const days = dayWords.length ? parseDays(dayWords, { on }) : [];
  const names = [];
  for (const word of words.filter(isClip)) {
    let found;
    try {
      found = await grade.find(word);
    } catch (error) {
      if (error.status === 404) throw new Error(`${word}: ${error.message}`);
      throw error;
    }
    const [where] = found.source.split(":");
    if (where === "cloud") names.push(found.name);
    else out(`${found.name} is ${where === "camera" ? "on the card" : "on this Mac"} already.`);
  }
  let queued = 0;
  if (names.length) queued += (await grade.bring({ names })).queued;
  for (const day of days) queued += (await grade.bring({ day })).queued;
  let state = await grade.bringing();
  if (!queued && !state.running) {
    if (days.length) out(`Every clip of ${days.join(", ")} in Cloudflare is on this Mac already.`);
    return 0;
  }
  let said = null;
  for (let missed = 0; state.running; ) {
    const shape = JSON.stringify([state.current?.name, state.landed, state.failed.length, Boolean(state.paused)]);
    if (said?.shape !== shape || now() - said.at >= beat) {
      said = { shape, at: now() };
      for (const line of bringLines(state)) out(line);
    }
    await sleep(every);
    try {
      state = await grade.bringing();
      missed = 0;
    } catch (error) {
      // The app restarting meanwhile, say: tried for a minute or so.
      if (++missed * every > 60_000) throw error;
      if (missed === 1) out(`${error.message}; trying again…`);
    }
  }
  for (const { name, why } of state.failed) out(`${name} didn't come: ${why}`);
  if (state.error) out(`Bring to Mac ended: ${state.error}`);
  else if (state.finished === "stopped") out("Bring to Mac was stopped before it was done.");
  // Each clip asked for by name is looked for where it should be now: on this Mac.
  const away = [];
  for (const name of names) if (!(await grade.find(name)).source.startsWith("mac:")) away.push(name);
  for (const name of away) out(`${name} isn't on this Mac.`);
  const came = state.landed + state.skipped;
  const whose = came === 1 ? "its" : "their";
  if (came) out(`${clips(came)} on this Mac in Movies/Original, kept here by name till ${whose} day is offloaded.`);
  return away.length || state.failed.length || state.error || state.finished !== "done" ? 1 : 0;
}

// ---- the commands ----------------------------------------------------------------------------------------------------

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** The switches a word names. */
function lanesOf(word) {
  const lanes = Object.hasOwn(LANES, word ?? "") && LANES[word];
  if (!lanes) throw misuse(`Which switch? camera, cloud or both, not "${word ?? ""}".`);
  return lanes;
}

/** Keeps the days, or offloads them with their clips kept by name, as the Footage tab's heading does. */
async function keepDays(args, keep, { grade, out, on }) {
  const before = await grade.summary();
  const days = parseDays(args, { listed: before.days.map((day) => day.day), on });
  const named = before.days.filter((day) => days.includes(day.day));
  // Offloaded, a day's clips kept by name go with it, as those brought back from the cloud are.
  const letGo = keep ? [] : named.flatMap((day) => day.keptClips);
  await grade.change({ keep: keep ? days : [], release: keep ? [] : days, letGo });
  const after = await grade.summary();
  for (const day of days) {
    const was = named.find((one) => one.day === day);
    const now = after.days.find((one) => one.day === day);
    if (!now) {
      out(`${day} ${weekday(day)}  nothing of it on this Mac or the card to offload`);
      continue;
    }
    const same = was && was.kept === now.kept && was.keptClips.length === now.keptClips.length;
    out(`${dayLine(now)}${same ? " (as it was)" : ""}`);
  }
  const going = after.days.some((day) => days.includes(day.day) && !day.kept && (day.clips || day.camera.clips));
  if (!keep && going && !after.run?.send.on) out("Mac → Cloud is off: bun run grade start cloud sends them.");
  return 0;
}

/**
 * Turns the switches on as the Footage tab's Start does: one that's on stays as it is, and one still pausing or
 * stopping is started once it has.
 */
async function startLanes(lanes, { grade, out, every }) {
  const told = new Set();
  const tell = (what) => {
    if (told.has(what)) return;
    told.add(what);
    out(what);
  };
  for (;;) {
    const { run } = await grade.summary();
    const off = lanes.filter((lane) => !run?.[lane].on);
    const ending = lanes.filter((lane) => run?.[lane].on && run[lane].mode !== "on");
    for (const lane of lanes.filter((one) => run?.[one].on && run[one].mode === "on"))
      tell(`${NAMES[lane]} is on already.`);
    if (off.length) {
      try {
        await grade.start(off);
      } catch (error) {
        // Another start under way, or a switch that came on meanwhile: looked at again.
        if (error.status !== 409 || !/^Already (starting|offloading)/.test(error.message))
          throw new Error(`Couldn't start ${off.map((lane) => NAMES[lane]).join(" and ")}: ${error.message}`);
        tell("Waiting for another start to finish…");
        await sleep(every);
        continue;
      }
    }
    if (!ending.length) break;
    for (const lane of ending) tell(`${NAMES[lane]} is still pausing; it starts once it has…`);
    await sleep(every);
  }
  const summary = await grade.summary();
  for (const lane of lanes) for (const line of laneLines(lane, summary)) out(line);
  return 0;
}

/**
 * Pauses the switches as the Footage tab's Pause does, once what's in flight is done; `now` cuts that, as Stop now
 * does. A switch already pausing isn't told again, which would cut what's in flight.
 */
async function stopLanes(lanes, now, { grade, out }) {
  const { run } = await grade.summary();
  const telling = lanes.filter((lane) => {
    const state = run?.[lane];
    if (!state?.on) return false;
    return now ? state.mode !== "stopping" : state.mode === "on";
  });
  if (telling.length) await grade.stop(telling, now);
  const summary = await grade.summary();
  for (const lane of lanes) for (const line of laneLines(lane, summary)) out(line);
  return 0;
}

/**
 * Waits for the switches to finish, saying each as it changes (a clip through, a wait begun or over) and every few
 * minutes besides. Says 0 once each is done with nothing passed over, else 1, with why.
 */
async function waitLanes(lanes, { grade, out, every, beat, now = Date.now }) {
  const said = {};
  let summary;
  for (let missed = 0; ; ) {
    try {
      summary = await grade.summary();
      missed = 0;
    } catch (error) {
      // The app restarting meanwhile, say: tried for a minute or so.
      if (!summary || ++missed * every > 60_000) throw error;
      if (missed === 1) out(`${error.message}; trying again…`);
      await sleep(every);
      continue;
    }
    const report = macReport(summary, { now: now() });
    for (const lane of lanes) {
      const raw = summary.run?.[lane];
      const shape = JSON.stringify([report.lanes[lane].state, raw?.waiting?.for, raw?.done, raw?.skipped.length]);
      if (said[lane]?.shape === shape && now() - said[lane].at < beat) continue;
      said[lane] = { shape, at: now() };
      for (const line of laneLines(lane, summary, now())) out(line);
    }
    if (!lanes.some((lane) => ON.includes(report.lanes[lane].state))) break;
    await sleep(every);
  }
  const report = macReport(summary, { now: now() });
  let code = 0;
  for (const lane of lanes) {
    const { state } = report.lanes[lane];
    const passed = report.skipped.filter((one) => one.lane === lane).length;
    if (state === "done" && !passed) continue;
    code = 1;
    if (state === "idle")
      out(`${NAMES[lane]} isn't on: bun run grade start ${lane === "copy" ? "camera" : "cloud"} starts it.`);
    else if (state === "stopped") out(`${NAMES[lane]} was paused before it was done.`);
    else if (state === "done") out(`${NAMES[lane]} is done, but passed over ${clips(passed)}.`);
  }
  return code;
}

/**
 * Runs a command, saying what it has to say through `out`; says the exit code. `grade` is the app (`gradeClient`), `on`
 * today, `every` how often a switch is looked at while waiting on it, and `beat` the longest `wait` goes unheard.
 */
export async function runCli(
  [command, ...args],
  { grade = gradeClient(), out = console.log, on = today(), every = 3000, beat = 5 * 60_000 } = {},
) {
  const flags = args.filter((arg) => arg.startsWith("--"));
  const words = args.filter((arg) => !arg.startsWith("--"));
  const unknown = flags.filter((flag) => !(command === "stop" && flag === "--now"));
  if (unknown.length) throw misuse(`${command} doesn't take ${unknown.join(" ")}.`);
  if (["start", "stop", "wait"].includes(command) && words.length !== 1)
    throw misuse(`${command} takes one of camera, cloud or both.`);
  if (command === "status") {
    if (words.length) throw misuse("status takes nothing more.");
    for (const line of statusLines(await grade.summary())) out(line);
    return 0;
  }
  if (command === "keep" || command === "offload") return keepDays(words, command === "keep", { grade, out, on });
  if (command === "start") return startLanes(lanesOf(words[0]), { grade, out, every });
  if (command === "stop") return stopLanes(lanesOf(words[0]), flags.includes("--now"), { grade, out });
  if (command === "wait") return waitLanes(lanesOf(words[0]), { grade, out, every, beat });
  if (command === "bring") return bringClips(words, { grade, out, on, every, beat });
  throw misuse(`There's no command ${command}.`);
}

const isMain = (() => {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  const args = process.argv.slice(2);
  if (args[0] === "--help" || args[0] === "-h" || args[0] === "help") console.log(USAGE);
  else if (!args.length || args.every((arg) => arg === "--open")) {
    // The app itself, opened in the browser, as `bun run grade` has always started it.
    if (!process.argv.includes("--open")) process.argv.push("--open");
    await import("./server.mjs");
  } else
    runCli(args).then(
      (code) => {
        process.exitCode = code;
      },
      (error) => {
        console.error(error.usage ? `${error.message}\n\n${USAGE}` : error.message);
        process.exitCode = error.usage ? 2 : 1;
      },
    );
}
