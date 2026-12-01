import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";
import { bringLines, gradeClient, parseDays, runCli, statusLines } from "./cli.mjs";

// `bun run grade`'s commands against a stand-in for the grade app's offload API: the days they name, what they ask the
// app, what they say, and how they end when it refuses.
const BROUGHT = "DJI_20261123101500_0007_D.MP4";
const NOW = Date.parse("2026-11-30T12:00:00Z");
const day = (day, more = {}) => ({
  day,
  clips: 0,
  bytes: 0,
  camera: { clips: 0, bytes: 0 },
  kept: false,
  keptClips: [],
  ...more,
});
const DAYS = [
  day("2026-11-28", { camera: { clips: 13, bytes: 12.8e9 }, kept: true }),
  day("2026-11-26", { clips: 14, bytes: 6.5e9, camera: { clips: 5, bytes: 2.1e9 } }),
  day("2026-11-23", { clips: 15, bytes: 4.8e9, keptClips: [BROUGHT] }),
];
const lane = (more = {}) => ({
  on: false,
  mode: "off",
  total: 0,
  bytes: 0,
  done: 0,
  doneBytes: 0,
  waiting: null,
  skipped: [],
  finished: null,
  error: null,
  current: null,
  ...more,
});
/** A run as `/api/offload` says it, each switch's state over an idle one's. */
const run = ({ copy = {}, send = {}, ...more } = {}) => ({
  running: Boolean(copy.on || send.on),
  copy: lane({ onCamera: 0, ...copy }),
  send: lane({ current: [], ...send }),
  sentBytes: send.doneBytes ?? 0,
  speed: null,
  ...more,
});
const summary = (more = {}) => ({
  camera: { mounted: true, clips: 20, bytes: 39.1e9 },
  mac: { clips: 14, bytes: 6.5e9, sent: 42 },
  transcripts: { done: 1, total: 1, current: null, waiting: 0, failed: 0, error: null, toSend: 0 },
  kept: { days: ["2026-11-28"], clips: [BROUGHT], count: 14 },
  days: DAYS,
  room: { free: 95.6e9, keepFree: 5e9 },
  clearCardAfter: "copied",
  keepingAwake: false,
  run: null,
  ...more,
});

/**
 * The app: `answer(method, path, body, url)` says `[status, json]`, by default the summary as `look()` says it at each
 * GET, and 200 to the rest. Says the client and every call made of it.
 */
function app({ look = () => summary(), answer = () => null } = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    const method = init.method ?? "GET";
    const { pathname: path, search } = new URL(url);
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    calls.push(body === undefined ? `${method} ${path}${search}` : `${method} ${path} ${JSON.stringify(body)}`);
    if (method !== "GET") expect(init.headers).toEqual({ "Content-Type": "application/json", "X-Grade": "1" });
    const [status, json] = (await answer(method, path, body, new URL(url))) ?? [200, method === "GET" ? look() : {}];
    return new Response(JSON.stringify(json), { status });
  };
  return { calls, grade: gradeClient({ url: "http://127.0.0.1:4777", fetcher }) };
}
/** Runs a command; says its exit code, what it said, and what it asked. */
async function ask(args, { look, answer, ...options } = {}) {
  const { calls, grade } = app({ look, answer });
  const said = [];
  const code = await runCli(args, { grade, out: (line) => said.push(line), on: "2026-11-30", every: 1, ...options });
  return { code, said, calls };
}

test("names days as 2026-11-23 or 23 Nov, its year the one this Mac lists or the latest that's been", () => {
  const listed = DAYS.map((one) => one.day);
  const on = "2026-11-30";
  expect(parseDays(["2026-11-23"], { listed, on })).toEqual(["2026-11-23"]);
  expect(parseDays(["23", "Nov"], { listed, on })).toEqual(["2026-11-23"]);
  // As the Footage tab writes a day, a weekday first; several, in any order, once each.
  expect(parseDays(["Mon 23 Nov,", "Nov", "26", "2026-11-23"], { listed, on })).toEqual(["2026-11-23", "2026-11-26"]);
  expect(parseDays(["23 november 2025"], { listed, on })).toEqual(["2025-11-23"]);
  // Not listed: the latest that isn't still to come.
  expect(parseDays(["5 Dec"], { listed, on })).toEqual(["2025-12-05"]);
  expect(parseDays(["29 Nov"], { listed, on })).toEqual(["2026-11-29"]);
  expect(parseDays(["23 Nov"], { listed: ["2025-11-23"], on })).toEqual(["2025-11-23"]);
  expect(() => parseDays(["2026-02-30"], { on })).toThrow("There's no day 2026-02-30.");
  expect(() => parseDays(["29 Feb 2026"], { on })).toThrow("There's no 29 february 2026.");
  expect(() => parseDays(["yesterday"], { on })).toThrow('Which day is "yesterday"? Give it as 2026-11-23 or 23 Nov.');
  expect(() => parseDays(["23"], { on })).toThrow('Which day is "23"?');
  expect(() => parseDays([], { on })).toThrow("Which days?");
});

test("status says each switch, the room, the card and each shoot day, kept or set to offload", () => {
  expect(statusLines(summary(), NOW)).toEqual([
    "Camera → Mac  off · 20 clips on the card to copy (39.1 GB)",
    "Mac → Cloud   off · 14 clips to send (6.5 GB); 42 already in the cloud, to remove from this Mac",
    "This Mac      95.6 GB free, 5.0 GB of it kept free",
    "Card          plugged in · each clip cleared from it once on this Mac",
    "Shoot days (kept stays on this Mac; offload goes to the cloud)",
    "  2026-11-28 Sat  kept     13 clips on the card (12.8 GB)",
    "  2026-11-26 Thu  offload  14 clips on this Mac (6.5 GB), 5 on the card (2.1 GB)",
    "  2026-11-23 Mon  offload  15 clips on this Mac (4.8 GB), 1 kept by name",
  ]);
  // Going: how far each has got, what it's waiting for, what's in flight and what it passed over.
  const until = new Date(NOW + 4 * 60_000).toISOString();
  const going = summary({
    camera: { mounted: false, clips: 0, bytes: 0 },
    clearCardAfter: "sent",
    transcripts: { done: 0, total: 3, current: { name: "x" }, waiting: 2, failed: 0, error: null, toSend: 1 },
    run: run({
      copy: { on: true, mode: "on", waiting: { for: "camera", why: "The camera isn't plugged in", until } },
      send: {
        on: true,
        mode: "on",
        total: 80,
        bytes: 40.6e9,
        done: 7,
        doneBytes: 3e9,
        current: [
          { name: "DJI_20261126101500_0399_D.MP4", sent: 0.45e9, size: 1e9 },
          { name: "DJI_20261126101600_0400_D.MP4", sent: 0, size: 1e9 },
        ],
        skipped: [{ name: "DJI_20261126100000_0398_D.MP4", why: "It changed while it was read" }],
      },
      sentBytes: 3.45e9,
      speed: 12.4e6,
    }),
  });
  expect(statusLines(going, NOW).slice(0, 7)).toEqual([
    "Camera → Mac  on · waiting for the camera, tries again in 4 min",
    "Mac → Cloud   on · 7 of 80 clips · 3.5 of 40.6 GB · 12.4 MB/s · 50 min left",
    "              sending DJI_20261126101500_0399_D.MP4 (45%), DJI_20261126101600_0400_D.MP4 (0%)",
    "              passed over DJI_20261126100000_0398_D.MP4: It changed while it was read",
    "This Mac      95.6 GB free, 5.0 GB of it kept free",
    "Card          not plugged in · each clip cleared from it once in the cloud",
    "Transcripts   3 waiting, 1 to send",
  ]);
  const held = summary({
    run: run({ send: { on: true, mode: "on", waiting: { for: "owner", why: "Paused from the Footage tab" } } }),
  });
  expect(statusLines(held, NOW)[1]).toBe("Mac → Cloud   on · held by Pause all");
  const pausing = summary({
    run: run({ copy: { on: true, mode: "finishing" }, send: { on: true, mode: "stopping" } }),
  });
  expect(statusLines(pausing, NOW).slice(0, 2)).toEqual([
    "Camera → Mac  on · pausing after the clip in flight",
    "Mac → Cloud   on · stopping now",
  ]);
  const ended = summary({
    camera: { mounted: true, clips: 0, bytes: 0 },
    mac: { clips: 0, bytes: 0, sent: 0 },
    run: run({ copy: { finished: "stopped" }, send: { error: "The archive said 500" } }),
  });
  expect(statusLines(ended, NOW).slice(0, 2)).toEqual([
    "Camera → Mac  off · paused · nothing on the card to copy",
    "Mac → Cloud   off · failed: The archive said 500",
  ]);
});

test("offload lets go of a day with its clips kept by name, as the Footage tab does, and says how it stands", async () => {
  let days = DAYS;
  const { code, said, calls } = await ask(["offload", "23", "Nov"], {
    look: () => summary({ days }),
    answer: (method, path, body) => {
      if (method !== "PATCH") return null;
      days = DAYS.map((one) => (one.day === "2026-11-23" ? { ...one, keptClips: [] } : one));
      return [200, { days: ["2026-11-28"], clips: [] }];
    },
  });
  expect(code).toBe(0);
  expect(calls).toEqual([
    "GET /api/offload",
    `PATCH /api/offload/keep {"keep":[],"release":["2026-11-23"],"letGo":["${BROUGHT}"]}`,
    "GET /api/offload",
  ]);
  expect(said).toEqual([
    "2026-11-23 Mon  offload  15 clips on this Mac (4.8 GB)",
    "Mac → Cloud is off: bun run grade start cloud sends them.",
  ]);
});

test("keep keeps whole days and nothing else; a day already so says it was", async () => {
  let days = DAYS;
  const { said, calls } = await ask(["keep", "2026-11-26", "2026-11-28"], {
    look: () => summary({ days }),
    answer: (method) => {
      if (method !== "PATCH") return null;
      days = DAYS.map((one) => (one.day === "2026-11-26" ? { ...one, kept: true } : one));
      return [200, { days: ["2026-11-26", "2026-11-28"], clips: [BROUGHT] }];
    },
  });
  expect(calls[1]).toBe('PATCH /api/offload/keep {"keep":["2026-11-26","2026-11-28"],"release":[],"letGo":[]}');
  expect(said).toEqual([
    "2026-11-26 Thu  kept     14 clips on this Mac (6.5 GB), 5 on the card (2.1 GB)",
    "2026-11-28 Sat  kept     13 clips on the card (12.8 GB) (as it was)",
  ]);
  // A day with nothing here yet is kept for when it comes off the card; offloaded, there's nothing of it.
  let kept = false;
  const ahead = await ask(["keep", "1 Dec 2026"], {
    look: () => summary({ days: kept ? [day("2026-12-01", { kept: true }), ...DAYS] : DAYS }),
    answer: (method) => {
      if (method !== "PATCH") return null;
      kept = true;
      return [200, {}];
    },
  });
  expect(ahead.said).toEqual(["2026-12-01 Tue  kept     nothing here yet"]);
  expect((await ask(["offload", "2026-11-01"])).said).toEqual([
    "2026-11-01 Sun  nothing of it on this Mac or the card to offload",
  ]);
});

test("a change the grade app refuses ends in its own words, and one from before it could says to restart it", async () => {
  const refused = ask(["offload", "2026-11-26"], {
    answer: (method) => (method === "PATCH" ? [400, { error: "a day can't be both kept and offloaded" }] : null),
  });
  await expect(refused).rejects.toThrow("a day can't be both kept and offloaded");
  const older = ask(["keep", "2026-11-26"], {
    answer: (method) => (method === "PATCH" ? [404, { error: "not found" }] : null),
  });
  await expect(older).rejects.toThrow(
    "The grade app running is from before it could change single days. Restart it: launchctl kickstart -k gui/$(id -u)/dev.kualta.grade",
  );
  const away = gradeClient({
    url: "http://127.0.0.1:1",
    fetcher: async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    },
  });
  await expect(runCli(["status"], { grade: away, out: () => {} })).rejects.toThrow(
    "The grade app isn't answering at http://127.0.0.1:1 (ECONNREFUSED).",
  );
});

test("start turns on what's off as the Footage tab's Start does, and one still pausing once it has", async () => {
  let state = run({ copy: { on: true, mode: "on" }, send: { on: true, mode: "finishing" } });
  let looks = 0;
  const { code, said, calls } = await ask(["start", "both"], {
    look: () => {
      // Paused after its second look.
      if (++looks === 3) state = run({ copy: { on: true, mode: "on" }, send: { finished: "stopped" } });
      return summary({ run: state });
    },
    answer: (method, path, body) => {
      if (method !== "POST") return null;
      state = run({ copy: { on: true, mode: "on" }, send: { on: true, mode: "on" } });
      return [200, summary({ run: state })];
    },
  });
  expect(code).toBe(0);
  expect(calls).toEqual([
    "GET /api/offload",
    "GET /api/offload",
    "GET /api/offload",
    'POST /api/offload {"lanes":["send"],"unattended":true,"youtube":false}',
    "GET /api/offload",
  ]);
  expect(said).toEqual([
    "Camera → Mac is on already.",
    "Mac → Cloud is still pausing; it starts once it has…",
    "Camera → Mac  on · looking for clips",
    "Mac → Cloud   on · looking for clips",
  ]);
});

test("start waits out another start, and says why the app won't", async () => {
  let posts = 0;
  const { said } = await ask(["start", "cloud"], {
    answer: (method) => {
      if (method !== "POST") return null;
      if (++posts === 1) return [409, { error: "Already starting" }];
      return [200, {}];
    },
  });
  expect(posts).toBe(2);
  expect(said[0]).toBe("Waiting for another start to finish…");
  const refused = ask(["start", "cloud"], {
    answer: (method) =>
      method === "POST" ? [409, { error: "Pair the crossposter helper first: the offload goes through it" }] : null,
  });
  await expect(refused).rejects.toThrow(
    "Couldn't start Mac → Cloud: Pair the crossposter helper first: the offload goes through it",
  );
});

test("stop pauses after what's in flight as Pause does, never telling a pausing switch again but with --now", async () => {
  const pausing = summary({ run: run({ copy: { on: true, mode: "on" }, send: { on: true, mode: "finishing" } }) });
  const gently = await ask(["stop", "both"], { look: () => pausing });
  expect(gently.calls[1]).toBe('POST /api/offload/stop {"lanes":["copy"],"now":false}');
  const now = await ask(["stop", "both", "--now"], { look: () => pausing });
  expect(now.calls[1]).toBe('POST /api/offload/stop {"lanes":["copy","send"],"now":true}');
  // Off already, it's only said.
  const off = await ask(["stop", "cloud"]);
  expect(off.calls).toEqual(["GET /api/offload", "GET /api/offload"]);
  expect(off.said).toEqual([
    "Mac → Cloud   off · 14 clips to send (6.5 GB); 42 already in the cloud, to remove from this Mac",
  ]);
});

test("wait says each clip through and ends 0 once it's done, 1 if it failed, was paused or passed clips over", async () => {
  const sending = (done, more = {}) =>
    summary({
      mac: { clips: 2 - done, bytes: 0, sent: 0 },
      run: run({ send: { on: true, mode: "on", total: 2, bytes: 2e9, done, doneBytes: done * 1e9, ...more } }),
    });
  const looks = (...summaries) => {
    let at = 0;
    return () => summaries[Math.min(at++, summaries.length - 1)];
  };
  const done = summary({
    mac: { clips: 0, bytes: 0, sent: 0 },
    run: run({ send: { total: 2, bytes: 2e9, done: 2, doneBytes: 2e9, finished: "done" } }),
  });
  const fine = await ask(["wait", "cloud"], { look: looks(sending(0), sending(0), sending(1), done) });
  expect(fine.code).toBe(0);
  expect(fine.said).toEqual([
    "Mac → Cloud   on · 0 of 2 clips · 0.0 of 2.0 GB",
    "Mac → Cloud   on · 1 of 2 clips · 1.0 of 2.0 GB",
    "Mac → Cloud   off · done · nothing to send",
  ]);
  const failed = summary({ run: run({ send: { error: "Pair the crossposter helper first" } }) });
  expect((await ask(["wait", "cloud"], { look: looks(sending(0), failed) })).code).toBe(1);
  const paused = summary({ run: run({ send: { finished: "stopped" } }) });
  const stopped = await ask(["wait", "cloud"], { look: looks(paused) });
  expect([stopped.code, stopped.said.at(-1)]).toEqual([1, "Mac → Cloud was paused before it was done."]);
  const skipped = summary({ run: run({ send: { finished: "done", skipped: [{ name: "A.MP4", why: "gone" }] } }) });
  expect((await ask(["wait", "cloud"], { look: looks(skipped) })).said.at(-1)).toBe(
    "Mac → Cloud is done, but passed over 1 clip.",
  );
  const idle = await ask(["wait", "camera"]);
  expect([idle.code, idle.said.at(-1)]).toEqual([1, "Camera → Mac isn't on: bun run grade start camera starts it."]);
  // Both: until neither is on.
  const both = await ask(["wait", "both"], {
    look: looks(summary({ run: run({ copy: { on: true, mode: "on" }, send: { finished: "done" } }) }), done),
  });
  expect(both.code).toBe(1);
  expect(both.said.at(-1)).toBe("Camera → Mac isn't on: bun run grade start camera starts it.");
});

/** Bring to Mac's state as `GET /api/bring` says it, over an idle one's. */
const bringState = (more = {}) => ({
  total: 0,
  bytes: 0,
  landed: 0,
  skipped: 0,
  doneBytes: 0,
  failed: [],
  finished: null,
  error: null,
  arrived: 0,
  running: false,
  current: null,
  queued: [],
  gotBytes: 0,
  speed: null,
  paused: null,
  ...more,
});
const stem = (name) => name.replace(/\.[^.]+$/, "").toLowerCase();
/**
 * The app's answers with clips in places, `{ <name>: "cloud:2026-11-18" }`, and Bring to Mac going through `states`, one
 * at each look: once a run is done, each clip in the cloud that didn't fail is on this Mac.
 */
function bringApp(places, states, { queued = 1 } = {}) {
  let at = 0;
  const here = { ...places };
  return (method, path, _body, url) => {
    if (path === "/api/find") {
      const name = Object.keys(here).find((one) => stem(one) === stem(url.searchParams.get("clip")));
      if (!name) return [404, { error: "That clip isn't on the camera, this Mac or in Cloudflare" }];
      return [200, { source: here[name], name }];
    }
    if (path === "/api/bring" && method === "POST") return [200, { queued, bring: states[0] }];
    if (path !== "/api/bring") return null;
    const state = states[Math.min(at++, states.length - 1)];
    if (!state.running && state.finished === "done")
      for (const name of Object.keys(here))
        if (!state.failed.some((one) => one.name === name)) here[name] = here[name].replace("cloud:", "mac:");
    return [200, state];
  };
}
const CLIP = "DJI_20261118153608_0315_D.MP4";

test("bring brings a clip back by its name, says how far it's got, and ends 0 once it's on this Mac", async () => {
  const coming = (got, more = {}) =>
    bringState({
      running: true,
      total: 1,
      bytes: 4.8e9,
      gotBytes: got,
      current: { day: "2026-11-18", name: CLIP, size: 4.8e9, got },
      ...more,
    });
  const landed = bringState({ total: 1, bytes: 4.8e9, landed: 1, doneBytes: 4.8e9, gotBytes: 4.8e9, finished: "done" });
  const { code, said, calls } = await ask(["bring", "DJI_20261118153608_0315_D"], {
    answer: bringApp({ [CLIP]: "cloud:2026-11-18" }, [coming(0), coming(1.2e9, { speed: 40e6 }), landed]),
    beat: 60_000,
  });
  expect(code).toBe(0);
  expect(calls.slice(0, 2)).toEqual([
    "GET /api/find?clip=DJI_20261118153608_0315_D",
    `POST /api/bring {"what":"original","names":["${CLIP}"]}`,
  ]);
  // Never /api/jobs, which counts as a Grade page open and lets uploads go on unwatched.
  expect(calls.some((call) => call.includes("/api/jobs"))).toBe(false);
  expect(said).toEqual([
    "Bring to Mac  0 of 1 clip · 0.0 of 4.8 GB",
    `              bringing ${CLIP} (0%)`,
    "1 clip on this Mac in Movies/Original, kept here by name till its day is offloaded.",
  ]);
  expect(bringLines(coming(1.2e9, { speed: 40e6 }))).toEqual([
    "Bring to Mac  0 of 1 clip · 1.2 of 4.8 GB · 40.0 MB/s · 2 min left",
    `              bringing ${CLIP} (25%)`,
  ]);
});

test("bring passes over clips already here, brings a day's that aren't, and ends 1 saying why one didn't come", async () => {
  const here = "DJI_20261123101500_0007_D.MP4";
  const card = "DJI_20261130101500_0050_D.MP4";
  const gone = "DJI_20261118203054_0316_D.MP4";
  const why = `${gone} isn't in the archive any more`;
  const ended = bringState({ total: 2, landed: 1, failed: [{ day: "2026-11-18", name: gone, why }], finished: "done" });
  const places = { [here]: "mac:2026-11-23", [card]: "camera:2026-11-30", [gone]: "cloud:2026-11-18" };
  const { code, said, calls } = await ask(["bring", here, card, gone, "18", "Nov"], {
    answer: bringApp(places, [ended], { queued: 2 }),
  });
  expect(calls.filter((call) => call.startsWith("POST"))).toEqual([
    `POST /api/bring {"what":"original","names":["${gone}"]}`,
    'POST /api/bring {"what":"original","day":"2026-11-18"}',
  ]);
  expect(code).toBe(1);
  expect(said).toEqual([
    `${here} is on this Mac already.`,
    `${card} is on the card already.`,
    `${gone} didn't come: ${why}`,
    `${gone} isn't on this Mac.`,
    "1 clip on this Mac in Movies/Original, kept here by name till its day is offloaded.",
  ]);
  // A day with nothing to bring, and a clip nowhere.
  const nothing = await ask(["bring", "2026-11-23"], { answer: bringApp({}, [bringState()], { queued: 0 }) });
  expect([nothing.code, nothing.said]).toEqual([0, ["Every clip of 2026-11-23 in Cloudflare is on this Mac already."]]);
  const { grade } = app({ answer: bringApp({}, [bringState()]) });
  const nowhere = await runCli(["bring", "DJI_20200101000000_0001_D.MP4"], { grade, out: () => {} }).catch((e) => e);
  expect(nowhere.message).toBe(
    "DJI_20200101000000_0001_D.MP4: That clip isn't on the camera, this Mac or in Cloudflare",
  );
});

test("refuses what it doesn't understand before asking the app anything", async () => {
  for (const args of [
    ["start"],
    ["start", "everything"],
    ["stop", "cloud", "--hard"],
    ["wait", "cloud", "camera"],
    ["status", "now"],
    ["dance"],
    ["keep"],
    ["bring"],
    ["bring", "DJI_20261118153608_0315_D.MP4", "--now"],
  ]) {
    const { calls, grade } = app();
    const error = await runCli(args, { grade, out: () => {} }).catch((caught) => caught);
    expect(error.usage).toBe(true);
    if (args[0] !== "keep") expect(calls).toEqual([]);
  }
});

test("run from the terminal: prints status, and exits 1 with the app's words on a refusal, 2 on a misuse", async () => {
  let refuse = false;
  const server = createServer((req, res) => {
    res.writeHead(refuse ? 500 : 200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify(refuse ? { error: "The list of kept clips can't be read, so none are offloaded" } : summary()),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const cli = (...args) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [join(import.meta.dir, "cli.mjs"), ...args], {
        env: { ...process.env, GRADE_URL: `http://127.0.0.1:${server.address().port}` },
      });
      let [out, err] = ["", ""];
      child.stdout.on("data", (chunk) => {
        out += chunk;
      });
      child.stderr.on("data", (chunk) => {
        err += chunk;
      });
      child.on("exit", (code) => resolve({ code, out, err }));
    });
  try {
    const status = await cli("status");
    expect(status.code).toBe(0);
    expect(status.out).toContain("Shoot days (kept stays on this Mac; offload goes to the cloud)\n");
    refuse = true;
    expect(await cli("offload", "2026-11-26")).toMatchObject({
      code: 1,
      out: "",
      err: "The list of kept clips can't be read, so none are offloaded\n",
    });
    const misused = await cli("start", "everything");
    expect(misused.code).toBe(2);
    expect(misused.err).toStartWith(
      'Which switch? camera, cloud or both, not "everything".\n\nbun run grade [command]',
    );
    expect((await cli("--help")).out).toStartWith("bun run grade [command]");
  } finally {
    server.close();
  }
});
