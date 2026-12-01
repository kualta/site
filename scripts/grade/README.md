# Grade

A local app for grading camera footage in bulk before it goes into OpenFilm: pick a look, set exposure, white
balance, tint, contrast and saturation across many clips at once, and watch it live. Whole clips aren't exported: a
film is cut on small graded preview copies and rendered from graded trims of the seconds it uses (below). It's dark or
light as the Mac's appearance is set (or, in the composer's Grade tab, as the composer is); full screen stays dark.

On the owner's laptop it is always running: launchd starts it at login and restarts it if it exits
(`dev.kualta.grade`, `~/Library/LaunchAgents/dev.kualta.grade.plist`, log `~/Library/Logs/Grade/server.log`), from
the main checkout. Open http://127.0.0.1:4777 rather than starting it. It loads its code once, so after a
`scripts/grade` change is merged and master is pulled there, restart it once nothing is exporting:

```sh
launchctl kickstart -k gui/$(id -u)/dev.kualta.grade
```

Elsewhere, start it by hand:

```sh
bun run grade          # http://127.0.0.1:4777, opens in the browser
```

With the agent running, port 4777 is taken. To try a branch, start it on another port, and point it at other folders
too, since a second server reads and writes the same grades and exports (it only reads LUTs, so it can share them):

```sh
GRADE_PORT=4778 GRADE_ROOT=/tmp/grade/movies GRADE_DATA=/tmp/grade/data GRADE_CACHE=/tmp/grade/cache \
  GRADE_LUTS="$HOME/Library/Application Support/Grade/luts" bun run grade
```

## Where clips come from

**Clips from** (top bar) lists shoot days from two places, and the days in Cloudflare:

- **Pocket 4P**: the camera's card while it's plugged in (`/Volumes/Pocket4P/DCIM`, `GRADE_CAMERA`), by the date in
  each DJI file name. Clips stay on the card: nothing is copied off it, and nothing is written to it except by ⌘⌫
  (below). Thumbnails come from the still each DJI file carries; a clip's preview is made from the card when you
  select it.
- **On this Mac**: the video in `~/Movies/Original/`, for clips that aren't on the camera, by the date in a DJI name
  or else the file's own date.

**Cloudflare**, the last group, lists the days with clips that were offloaded and aren't on this Mac, to bring back
(below).

Each day shows how many of its clips are graded, and the clip list can show only graded or ungraded clips. A clip is
graded once it has a grade made here: one that moves it from the look it starts on (below), and isn't the look an
offload gives log clips nobody graded. Exports don't count.

## What the app writes

```
~/Movies/                                 GRADE_ROOT
  Original/                               clips on this Mac (above)
  Exported/                               exports and nothing else:
    DJI_…_0234_D_f0102.png                  Export frame: frame 102, graded, full size
    DJI_…_0234_D.mp4                        a whole clip's export, from before they stopped (or `POST /api/export`)
~/Library/Application Support/Grade/      GRADE_DATA
  grades.json                             every clip's grade, by file name, saved as you work
  exports.json                            what each export was made with: source, base look, grade, key, quality,
                                          and what encoded it
  encoder.json                            what trims and preview copies are encoded on, as chosen (below)
  ledger.json                             the footage ledger (below), also kept in the site's archive
  offloaded.json                          what each offloaded clip was (below)
  keep.json, offload.json                 what's kept on this Mac, and when the card's copies go (below)
  asked.json                              the Footage tab's Start and Pause of each switch done here (below)
  backup.json                             which of the settings above the archive has
  transcripts/<day>/                      <clip>.vtt and <clip>.json: what's said in each clip on this Mac or
                                          offloaded from it (below)
  transcripts.json                        which clips have one, and which of those are in the archive
  previews.json, trims.json               what each of a film's preview copies and trims was made from (below)
  luts/                                   GRADE_LUTS: base looks (below)
~/Library/Caches/Grade/                   GRADE_CACHE: metadata, thumbnails, previews; safe to delete, but for
  audio/<day>/                              the sound of clips not transcribed yet
  previews/<clip>.mp4                     a film's preview copies, and its trims (below): made again when asked
  trims/<clip>-<start ms>-<end ms>-<grade hash>.mp4
```

Clips are known by file name, so a clip graded off the card and the same clip copied into `Original/` share one grade.

## The ledger, the composer's Footage tab, and its Grade tab

The app keeps the footage ledger: a record of every clip it has ever seen, with its profile, its grade, and where its
copies are (the original on the camera, on this Mac in `Original/` or in the Cloudflare archive; the graded copy on
this Mac in `Exported/`, in the Cloudflare archive or on YouTube). It's shown in the composer's **Footage** tab
(post.kualta.dev/footage, **Footage** in the top bar), from phone or laptop; here, the selected clip's panel says where
its copies are in a line.

The server looks every 30 seconds (and after an export or ⌘⌫) and merges what it sees into what it knew, so a clip
off the card or the Mac keeps its record. What it can't look at keeps its last answer: the card's clips while it's
unplugged (the Footage tab says as of when), and the archive between askings (every 10 minutes). The sources:

- the card and `Original/`, and each clip's profile from its metadata (clips not yet probed are probed a few at a
  time, none while an export reads the card);
- `grades.json`, `exports.json` and `Exported/`;
- YouTube: the crossposter helper's `.publisher/footage.json` in this checkout (`GRADE_PUBLISHER` names the folder),
  what the footage archive put up;
- Cloudflare: the archive's film projects, each manifest read once per archiving. A file of a clip's that's the
  original's size is the original; any other is a graded copy, the current one when it's the export's size (the same
  goes for YouTube);
- films: the OpenFilm projects in `~/Movies/OpenFilm/Projects` (`GRADE_PROJECTS`) and in the archive, each with the
  ledger's clips in its `assets/` and `zh/assets/` (`projects` in the ledger, with whether it's on this Mac and
  archived). The composer's Pipeline pieces name a film or a shoot day and say how its clips stand.

`ledger.json` is the ledger as last merged. Whenever anything in it changes it's sent whole to the site's archive
(`ledger/footage.json`, through `helper/archive/ledger` on the helper's pairing), but only once the archive's copy has
been read back and merged in, so a fresh `ledger.json` on a new Mac can't drop clips only the archive knows. Each
clip's thumbnail is made in the cache a dozen per look, log, from the original's still or a frame (or from the graded
copy once the original is gone, which `thumb-copies.json` notes), and stays there. It goes to
`ledger/thumbs/<clip>.jpg` graded as the clip would export (`thumbs.mjs`): through its saved grade, else its profile's
default look, by the LUT an export bakes, from the cached picture and what its original was probed as (the cache's
`meta.json`), so it's graded again after the clip has left this Mac. The record's `thumb` says what it went through:
that grade's key (deflicker aside: a still can't show it), or `true` for one sent as it was made (Rec.709 as shot, one
made from the graded copy, or one whose look has no LUT here, which the log says once). It goes again only when that
changes, at most 24 a look as the ledger goes: the pictures sent before they were graded all go again, graded, 350 of
them in 15 looks. The tabs ask for it by its key, so a regraded picture isn't the browser's day-old copy. On
D-Log2 through OpenDRT Colorful it's within 2 to 4 levels of the export's frame over a region, red and blue a little
low: DJI's still is its first frame a touch darker. Along with a
ledger that's sent go `grades.json` and `exports.json`, as the archive's `_settings` project: only if they changed, and
at most every 10 minutes (`bun run publisher restore _settings <folder>` brings them back). Without a paired helper all
of it stays on this Mac.

With them go the looks they use, small, for the composer's Archive tab to grade an offloaded original with
(`looks.mjs`): each base look a grade names, and each profile's default (the first of `DEFAULT_LOOKS` it has), as
`looks/<profile>/<look>.cube` at 33³ for every profile that has that look. Each is the app's own `.cube` resampled at a
33³ grid the way `composeLut` samples it, about a megabyte, and made again only when its file changes. Never the LUT
folder itself (777 MB, much of it others'). The archive bucket is private and only the owner's sign-in reads these:
the Fujifilm-derived ones are for personal, noncommercial use, as the pack is.

**Grade tab.** post.kualta.dev/grade shows this app in a frame, loaded from http://127.0.0.1:4777: it still reads
the card and `~/Movies` itself, previews on the browser's GPU and exports with ffmpeg here. The frame is allowed local
network access, and Chrome asks once whether post.kualta.dev may reach this device: allow it. Away from the Mac, or
until it's allowed, the tab says so. Only the composer may frame the app (`frame-ancestors`: post.kualta.dev, and the
site run locally on port 4321). In the frame the app says it's there, opens the clips the Footage tab's **Grade**
asks for (`#clip=<file>` in its address, or a message; `/api/find` says which day holds it), takes the composer's light
or dark, and says how far its offload and export are, each time it reads `/api/jobs`, for the composer's title.

**The Footage tab's player.** A clip opened in the Footage tab plays from here when the ledger has its original on this
Mac or the card and the browser can reach the app (the Mac's own, with local network access allowed), free and at once;
otherwise from Cloudflare, if it's there; otherwise the player says where it is ("It's on the Mac. Open this page
there…"). `GET /footage/<clip>` says what the clip is (its file, on the Mac or the camera, its day, size, recorded time,
profile, duration, the camera's white balance, its grade as saved here, and whether its transcript is here);
`/footage/<clip>/original` streams it, seekable; `/footage/<clip>/transcript.vtt` is its transcript from
`transcripts/`, and `/footage/<clip>/transcript.json` that with every word's time (below). `<clip>` is a file's name,
with or without its extension and in any case, and only a clip the app lists (`Original/`, the card) is
served. It's read only, and only for the composer: a request has to carry `Origin: https://post.kualta.dev` (or
`http://localhost:4321`), which the answer allows by CORS so the player can draw the clip on its GPU. Any other origin,
or none (a plain `<video>` or link on some other page), gets a 403. A preflight is answered for `Range`, and for
Chrome's private network ask.

**The offload in the Footage tab.** The offload is run from the composer's Footage tab, at **This Mac**, on the laptop
or the phone: each switch's Start, Pause and Stop now, and when the card is cleared; and the shoot days kept on this Mac
from the footage grid's day headings there.
The app has no Offload menu of its own: **Offload** in its bar opens This Mac, as the offload in the status line does.
That line says the offload short, "Offloading 7 / 167 · 12.1 h left" (the clips sent of those to send, or with only
Camera → Mac on, copied of those to copy; then the time left, or what holds it: paused, waiting for the camera, can't
reach Cloudflare, waiting for room, stopping). Both open the composer's Footage tab at **This Mac**: framed, the app asks
the composer to open it (a `grade-footage` message to the composer's origin only, heard only from the app's own frame);
in a tab of its own it opens post.kualta.dev/footage#this-mac in another. After a run, what went wrong stays in the line
as before.

What This Mac shows comes from `report.mjs`: what `GET /api/offload` knows (each switch's state, speed, time left and
what it waits for; the clips on the card to copy and in `Original/` to send; the clips passed over and why; the
transcripts waiting, failed and to send; the days kept; each shoot day with clips here or on the card, with its clips
and bytes in `Original/`, those on the card not here yet, whether the whole day is kept and which of its clips are kept
by name; when the card is cleared), the space on the card while it's plugged in (used of its size, by `statfs` of
`GRADE_CAMERA`, in tenths of a GB) and on the Mac's volume that holds `~/Movies` (in whole GB), and which of the tab's
asks it has taken (below), sent to `helper/footage/mac` on the helper's pairing. Nothing in
it counts from when a run started: the app runs on, so it says how things stand. The site keeps it as one small object.
It goes as soon as what the tab shows changes: the card plugged in or pulled out (`mount.mjs` watches the folder volumes
appear in, `/Volumes`, and looks every 3 seconds besides; Camera → Mac, if it's waiting for the card, tries it at once),
a switch starting, stopping, finishing or waiting, a clip starting or done, a transcript made, the kept list, when the
card is cleared, an ask taken; at most one every 2 seconds. Numbers that only move (bytes, speed, time left, space) go every 4 seconds
while a run goes and the Footage tab is open (which the site's answers say), and otherwise every 30 seconds while a run
goes (`GRADE_REPORT_EVERY`) and every 10 minutes while none does. At those paces it's said again even unchanged, and each
report says its pace (`every`), so the tab greys a report older than half as long again in a run (45 seconds) or twice
it otherwise (20 minutes), with when it last heard from the Mac. One that doesn't get there is tried again in 5 seconds,
then twice as long each time up to a minute: the log says why once, and when it gets through again. Camera → Mac's speed
is measured over the last 30 seconds' looks.

**The tab's asks** (`asks.mjs`). Whatever the owner asks of the offload in the Footage tab goes the same way, from any
device: the site keeps the last ask of each kind with when it was asked, in the media bucket, never D1
(`footage/lanes.json` for each switch's, `footage/offload.json` for the kept days' and the card's); this app hears them
with Pause all (below) and in the answers to its reports, and does each once, by when it was asked: so within 4 seconds
while the Footage tab is open (30 otherwise), and the tab says it's on its way ("Starting…", "Pausing…", "Stopping…",
"Keeping…", "Offloading…", "On the way to the Mac") until the report, sent as soon as it's taken and read by the tab every
3 seconds, says it's been taken (and why, if it couldn't be). What's been done is kept in `asked.json` beside
`grades.json`, so a restart does none again, and one asked while the app wasn't running is done when it starts. The last
ask wins, from wherever: the HTTP API (below) works as before, and the tab's next ask overrides what it did. Nothing
starts or changes what's kept by itself: only the owner's click in the tab, or a request to the API.

**Start, Pause and Stop now.** Each switch in This Mac has its own **Start** and **Pause**:

- **Start** turns the switch on as the owner runs it: `{"unattended": true, "youtube": false}`, the card cleared as last
  chosen (below), and the kept days and clips kept on this Mac as ever. Asked of a switch still stopping, it starts once
  that one has.
- **Pause** stops the switch once what's in flight is finished (the clip being copied, the two being sent, with their
  manifest saves and deletions), and nothing more is begun. Asked again, it changes nothing: it never cuts what's in
  flight.
- **Stop now**, beside "After the clips in flight" while a switch pauses, cuts what's in flight: the uploads, the manifest
  saves and the copy stop where they are, nothing of theirs is deleted, and each clip goes again from its start the next
  time.
- With **Pause all** on, a switch that's on holds ("Held by Pause all") and goes on when everything does. Start and
  Pause still work meanwhile: a switch started then waits for **Resume all**, and one paused then stays off after it.

**Shoot days.** The report lists every shoot day with clips in `Original/` or on the card (or kept), and the Footage
tab's footage grid, which groups every clip by its shoot day, says on each day's heading how it's kept: **Kept on this
Mac**, **Goes to the cloud**, "2 clips kept" for a day only some of whose clips are kept by name (those brought back), or
"Not on this Mac" for a day with nothing here or on the card to come. A day not kept is what Mac → Cloud sends and then
deletes from this Mac, so that's the default. The heading's **Keep** or **Offload** changes its day, one day a click.
Offloading a day lets go of its clips kept by name too; keeping it again keeps them. The site keeps the change as a change, `{ keep: [days], release: [days], letGo: [clips], at }`,
folding each ask into the one the Mac hasn't taken yet (by the Mac's last report), so two asks before it hears either
both count, and a day's last ask wins. This app puts it into `keep.json` through `keep.mjs`, as `POST /api/offload/keep`
would: the same checks (a list it can't read changes nothing, and says so), every other day and clip as it is, and an
offload going hears it at once. A day kept while Mac → Cloud runs isn't sent from then on; one offloaded is sent.

**When the card is cleared.** This Mac's **Card cleared once** chooses **On the Mac** or **In the cloud**: when Camera →
Mac deletes each clip from the card (below). It's asked the same way, kept in `offload.json`, and the next run and the one
going both follow it.

**Pause all.** The Footage tab's **Pause all** holds every job here, and **Resume all** lets them go on (`pause.mjs`). The
site keeps the flag; this app hears it in the answer to its report, and asks `helper/footage/lanes` for it (with the
tab's asks, and whether the tab is open) at start (before Whisper picks up where it was) and every 30
seconds (`GRADE_PAUSE_EVERY`), every 4 while the Footage tab is open (`GRADE_WATCHED_EVERY`): on the reporter's looks,
and only when no report's answer has said it in that time. Each request costs the site a D1 row read (the pairing's):
at most about 21,600 a day with the tab open all day, about 3,000 otherwise.
`pause.held()` is the one check (passed on as `pausedAll`), and whatever starts work in the background should honour it
too:

- the offload: Mac → Cloudflare waits between 16 MiB parts, as it does while no page is open, and Camera → Mac between
  clips, each saying it waits for `owner`, "Paused from the Footage tab";
- Whisper finishes the clip it's on and starts no other; the transcripts going up wait between files;
- exports, and a film's preview copies and trims (film.mjs): the one being made is finished and the rest wait;
- clips brought back from Cloudflare: the one coming lands and the next waits.

Each goes on where it waited, no part sent twice. The status line says "Paused from the Footage tab", and This Mac's
switches "Held by Pause all". It's apart from the offload's own pause and from **Pause**.

## Offload: the card to this Mac, this Mac to Cloudflare

The offload has two switches, each started and stopped by itself while the other is on or off, from the Footage
tab's This Mac (above) or the HTTP API (below). Nothing starts until one is asked for, and after a restart of the server
nothing starts by itself. Only originals go: exports stay in `Exported/`.

- **Camera → Mac** copies the card's clips, a clip at a time, oldest first, while this Mac has room for the next with
  `GRADE_KEEP_FREE` (5 GB) to spare: into `Original/` (as a hidden `.part` until it's checked), hashed (SHA-256) as
  it's read, read back and checked against that, and given the card's time. Then the card's clip is deleted with its
  `.LRF`: once on this Mac, or once in Cloudflare, as This Mac's **Card cleared once** last chose (remembered); a kept clip
  (below) once it's on this Mac either way. A clip that's in `Original/` already is checked against the card instead
  of copied; one of its name that isn't it is never written over. Nothing is sent.
- **Mac → Cloudflare** sends what's in `Original/`, two clips at a time: each unless the archive already holds those
  bytes (whole up to 16 MiB, else 16 MiB a request, so each lands well inside a request's ten minutes on a slow uplink;
  through `helper/archive` on the helper's pairing), filed in its shoot day's manifest in the archive,
  `_originals-<day>` (as `assets/<file>`, the manifest saved again after every clip), recorded in `offloaded.json`,
  then deleted from this Mac, which makes room for the next clip off the card. A file changed in the last two minutes
  may still be being written, and waits. The card isn't looked at.

Each switch deletes only what it takes from: the card's clips only Camera → Mac, this Mac's only Mac → Cloudflare. So
with **Once in Cloudflare** the card is cleared while both are on, as each clip is checked (Camera → Mac stays on until
then), or by Camera → Mac the next time it is. Mac → Cloudflare ends once there's nothing left to send and nothing more
coming off the card, so start the two together, or Camera → Mac first.

**Checked before anything goes.** R2 checks a file sent whole against its hash but not one sent in parts, so a clip over
16 MiB is read back in full and hashed before its Mac copy goes: each is downloaded once as well as uploaded, and one
that doesn't match is sent once more. Parts are put together only if what went up hashes as the file did. Every save of
a day's manifest, from whichever run, waits for the one before it, starts from what the archive has of the day by then,
and is read back: a clip's copies go only once its day lists it and the record is on disk. A clip already recorded is
only deleted, once the archive says it holds its hash and the file is that one (hashed on the Mac; the card's is read
and hashed too, unless it has the time it had when it was read off the card); one the archive has lost goes again, its record forgotten till it's
checked. An original listed in the archive gives way only to a larger one of its name, and stays listed itself, in
`replaced/`, so part of a clip never takes its place: another is passed over, and stays where it is. Nothing goes that was written to since it was listed, that's being exported, or
that's kept (below).

**Pause** finishes the files in flight (the clip being copied, the two being sent, their manifest saves and deletions)
and then stops; **Stop now** cuts them (`POST /api/offload/stop`, and `"now": true`).

**Picking itself up.** A switch that's on stays on when the camera is unplugged or the network or the site fails
(a request that times out, a 5xx, a 401, 403 or 429): it says what it's waiting for and tries again after 30 seconds,
then twice as long each time up to 10 minutes. The clip in flight starts over. With no room on this Mac, Camera → Mac
waits for some. A clip that fails five times while the rest works (or never reads back as it was sent) is passed over
until the switch is next started, which This Mac, the status line and the log say, with why.

**Asleep.** A try this Mac slept through, a request cut short by it, isn't one of a clip's five and makes the waits no
longer: once it wakes, the network has 10 seconds to come back and the clip goes again. The log says so once a wake
("the Mac slept 14 min; not counted"). With its lid closed on battery it wakes for a moment every quarter of an hour,
and a request longer than that would otherwise fail at each. Node's own clocks and timers go on through a sleep on
macOS as the wall clock does, so a sleep is told by the server not having run for over 30 seconds.

**Kept awake.** While a switch is at work (copying, hashing, sending, reading back or filing), this Mac is kept from
sleeping when idle, by one `caffeinate -i -w <the server's pid>`, which goes with the server however it ends. It's let
go once none has been at work for 10 seconds: all off, paused, or waiting for the camera, room or the network. The
display may sleep, a closed lid sleeps the Mac all the same, and no power setting is touched. The status line says
"keeping this Mac awake", and `GET /api/offload` `keepingAwake`; `"keepAwake": false` in a request keeps it off for the
run.

**The pause.** A run started by the API without `"unattended": true` pauses its uploads between parts, keeping the
parts sent, while no Grade page has asked how things are going for a minute, and goes on when one does; the switch says
so. A Start from the Footage tab is unattended, so it never does. Camera → Mac doesn't pause for this; only for **Pause
all** (above).

**Kept.** Shoot days kept from the Footage tab (**Shoot days**, above), and clips named in `keep.json` (those brought back, above all; by name without
extension), are kept on this Mac. Camera → Mac copies them like any other and deletes each from the card once its copy
here is checked, with **Once in Cloudflare** too, as they never go there; they count among those to copy, and once
copied they're done. Mac → Cloudflare never sends them, never deletes them, even ones the archive has, and doesn't
count them. They're transcribed like any other, and their transcripts stay on this Mac. A day with some of its clips
kept shows a dash, and a click lets those go. While `keep.json` can't be read nothing is taken or deleted.

`offloaded.json` (beside `grades.json`) records each clip's hash, size and day, and for one read off the card the time
its file had there (`card`). Started by hand or by a script:

```sh
curl -X POST http://127.0.0.1:4777/api/offload -H 'X-Grade: 1' -H 'Content-Type: application/json' -d '{
  "lanes": ["copy", "send"], "unattended": true, "clearCardAfter": "sent", "youtube": false }'
```

`lanes` are the switches to start (`copy`, `send`; without it, both, the card's if it's plugged in); none only changes
how the run goes, and any other is refused. `POST /api/offload/stop` takes `lanes` too, and `now`; `GET` and `POST
/api/offload/keep` read and set `{ "days": [], "clips": [] }`, and `PATCH` changes it as the Footage tab does, `{ "keep":
[days], "release": [days], "letGo": [clips] }`, the rest as it is (`keep.mjs`'s `change`); `GET /api/offload` says how
it all stands.

**From the terminal.** `bun run grade <command>` (`cli.mjs`) does what the Footage tab does, through that API, for the
owner and for agents working on films; a change made so shows in the tab like any other, as the report carries it. It
asks the app at `GRADE_URL`, else `http://127.0.0.1:$GRADE_PORT` (4777), and ends 1 with the app's words when it refuses.
With no command, `bun run grade` starts the app (above).

```sh
bun run grade status                  # each switch, the room here, the card, each shoot day: kept or set to offload
bun run grade keep 2026-11-23         # keep days on this Mac (also "23 Nov"); Mac → Cloud doesn't send them
bun run grade offload 2026-11-23      # offload days and their clips kept by name: sent, then deleted here
bun run grade start camera|cloud|both # as the tab's Start: unattended, nothing to YouTube, the card cleared as chosen
bun run grade stop camera|cloud|both  # as its Pause, after what's in flight; --now as Stop now
bun run grade wait camera|cloud|both  # until it's done; ends 1 if it failed, was paused or passed clips over
bun run grade bring <clip|day>...     # Bring to Mac, and wait till they've landed; ends 1 if one didn't come
```

`keep` and `offload` change those days only (`PATCH /api/offload/keep`), and `offload` lets go of the day's clips kept
by name, as the tab does. `start` leaves a switch that's on as it is and starts one still pausing once it has; `stop`
never tells a switch already pausing again, which would cut what's in flight, unless it's `--now`. A day whose clips are
in the archive already is only checked and deleted from this Mac, not sent again (**Checked before anything goes**,
above).

**Transcripts.** Every clip on this Mac gets one, so a film can start from the words: each the app lists in `Original/`
(a camera's clips and an iPhone's alike), kept or not, and each offloaded from there. A clip only on the
card or only in Cloudflare gets none here; one brought back does, once it's on the Mac. At start and every minute
(`GRADE_TRANSCRIBE_EVERY`, in ms; 0 never) the app looks over this Mac's clips and queues those without a transcript.
Whisper (`mlx-community/whisper-large-v3-turbo` on the GPU, the language its own guess) transcribes them in the
background, one clip at a time, the newest shoot day's first (that's what gets edited), half a minute or so for ten
minutes of sound. None is started while an export, a film's preview copy or trim, or a clip's preview is being made or
waits to be, or while everything's paused; a clip still being written (changed in the last two minutes) waits for a
later look. A queued clip's sound is taken out of it (copied, a second or two) into the cache when its turn comes. A
clip going to Cloudflare has it taken as soon as it's on the Mac, as before, and its Mac copy waits for that and nothing
more: sound the queue is taking already is waited for rather than taken twice, which never holds a deletion up longer
or changes one. The bar says "Transcribing 3 of 12", and This Mac in the Footage tab how many wait. Each transcript is
kept here as a `.vtt` (read it, search it) and a `.json` (Whisper's segments with every word's time), and its sound is
deleted. A clip transcribed isn't transcribed again, unless its transcript's files go or the clip changes size.

A kept clip's transcript stays on this Mac. Those of clips sent to Cloudflare are sent up while Mac → Cloudflare is on,
and filed beside their clips in the day's manifest, as `transcripts/<clip>.vtt` and `.json`; ones finished after it
ended go the next time, which it starts for even if they're all there is to send. The ledger marks a clip `transcript`
once its transcript is in the archive, and counts neither file as footage.

Whisper's word times run 0.15-0.5 s early on street audio: the transcript is for reading and searching, and cuts still
need forced alignment.

It runs `uvx --offline --from mlx-whisper mlx_whisper` (uvx by its path, `GRADE_UVX` names another) and downloads
nothing, so both have to be in their caches already. If it's missing or fails, the bar says how many clips aren't
transcribed, with why in its tooltip (and once in the log), and their sound is kept: it's tried again when Mac →
Cloudflare next starts and when the server does, which is also when sound left by a restart is picked up; the looks
every minute leave them till then. A clip with no sound has no transcript, one nobody speaks in an empty one, and one
whose sound can't be taken goes on without: its video is in the archive all the same.

While anything is being sent, and not paused, the grade app keeps the composer counted as watching the footage uploads
(`helper/footage/watch`), so the helper puts graded clips up to YouTube meanwhile, as it does while the Footage tab is
open; `"youtube": false` in the request keeps that off for the run. Log clips without a grade get the default look as
settings first (`GRADE_DEFAULT_LOOK`, OpenDRT Colorful), to change before any render; they still count as not graded. The ledger counts offloaded clips
as in Cloudflare (an archived file the original's size) as they go, and reads the archive's own list of them at most
every 10 minutes and once a run is over; `_originals-*` aren't films. To bring a day back, transcripts and all:
`bun run publisher restore _originals-<day> <folder>`.

**Transcripts on disk, for tools.** Local tools (the `/openfilm` skill) read the files directly, the app running or not:

```
~/Library/Application Support/Grade/       GRADE_DATA
  transcripts/<day>/<stem>.vtt             WebVTT, a cue per segment from its first word to its last
  transcripts/<day>/<stem>.json            the same, with every word's time
  transcripts.json                         what's known of each clip's, by "<day>/<file>"
```

`<stem>` is the clip's file name without its extension, as it is on disk (`DJI_20261121143012_0042_D`, `IMG_4857`), and
`<day>` its shoot day as the app files it: the date in a DJI name, else the file's modification date, in local time.
To find a clip's by name, look for `transcripts/*/<stem>.json`; the same name on two days is two clips, each the `day`
it says.
Each file is written whole and then moved into place, so one that's there is complete. A `.json` is Whisper's answer
with four fields first:

```json
{
  "clip": "DJI_20261121143012_0042_D.MP4",
  "day": "2026-11-21",
  "model": "mlx-community/whisper-large-v3-turbo",
  "transcribedAt": "2026-11-25T10:02:11.042Z",
  "text": " What's said, all of it.",
  "language": "en",
  "segments": [
    {
      "id": 0, "seek": 0, "start": 0.56, "end": 5.76, "text": " What's said,",
      "tokens": [50365, 708], "temperature": 0, "avg_logprob": -0.21, "compression_ratio": 0.89, "no_speech_prob": 0.01,
      "words": [
        { "word": " What's", "start": 0.56, "end": 0.92, "probability": 0.94 },
        { "word": " said,", "start": 0.92, "end": 1.3, "probability": 0.88 }
      ]
    }
  ]
}
```

Times are seconds from the clip's start, and run early (above); a word keeps its leading space, and a number Whisper
couldn't give (NaN) is `null`. A clip nobody speaks in has no segments. In `transcripts.json` (`{ "version": 1,
"clips": { … } }`) each clip has its `size`; once transcribed, `made` (when), `language` and `words` (how many); once
filed in the archive, `sent` (a kept clip's never is); and `silent` if it has no sound, so no transcript. Over HTTP,
`GET /footage/<clip>/transcript.json` and `.vtt` serve them to the composer's pages alone (above).

## Bring to Mac: from Cloudflare back here

Under **Cloudflare**, **Clips from** lists each shoot day with clips the archive has and this Mac doesn't. Picking one
lists them with their sizes, and **Bring** gets one back into `Original/`. **Bring all** takes every clip of the day
that isn't here. A brought clip is in its day under **On this Mac** again, with the grade it had (its button then says
**Grade**, and opens it there). The status line says how far it is and **Stop bringing** ends it. A clip asked for by
name (`#clip=<file>`, or the composer's message) that's neither on the card nor here opens its day in Cloudflare,
marked; the Footage tab's **Grade** button is off for those.

Originals are in `_originals-<day>` projects in the archive, each clip as `assets/<file>`. Only they come back: graded
copies offloaded before (`_graded-<day>`) stay in the archive, and one is made again from its original. A day's
manifest is read once each time it's archived, and the list of days again when an offload ends, after an hour, or on
**Refresh**. Nothing is ever written to the archive. What's on this Mac is told by name and size.

Clips come one at a time, each streamed to a hidden `.<file>.bring.part` beside where it goes and hashed as it comes. It
takes its name only if its size and SHA-256 are what its manifest lists, with the time it had, and never over a file
that has that name by then: the very same file is skipped, another is left as it is and the clip stays in Cloudflare,
saying so. One that's stopped, fails or comes back different leaves nothing here; a clip's own trouble lets the next
come, and the archive out of reach ends the run. The `.part`s of a server killed meanwhile go when it starts again. A
clip of 3.5 GB takes about 15 minutes at 30 Mbit/s.

It starts only if `GRADE_KEEP_FREE` (5 GB) stays free after all that's asked for, and with room for what an export or the
offload's copy off the card has still to write (an export is counted at its original's size, times its quality). That's
looked at again before each clip and every few seconds during one: when room runs short the clip gives way, saying why.

A clip brought here is kept on this Mac (**Kept**, above) from just before it takes its name, so an offload that's on
doesn't take it off again: it stays until its day is offloaded, from its heading in the Footage tab (**Shoot days**,
above) or `bun run grade offload <day>` (**From the terminal**, above).

From the terminal, `bun run grade bring DJI_20261118153608_0315_D` brings clips by name (with or without the extension)
and `bun run grade bring 18 Nov` each clip of a day that isn't here, as **Bring** and **Bring all** do
(`POST /api/bring`, `{ names }` or `{ day }`). It says which named clips are on the card or this Mac already and leaves
them be, then waits for the run, watching `GET /api/bring` (not `/api/jobs`, which counts as an open Grade page and lets
uploads go on), and ends 1 if a clip didn't come. Agents making a film run it themselves, as the tools that find a clip
only in Cloudflare say to.

## Grading

- **Look**: the base look for the clip's camera profile, read from its own metadata tag. D-Log2, D-Log and HLG get
  the ACES conversions (from DJI's curve math, out through ACES 2.0 or 1.0), ARRI, AgX, OpenDRT, Fujifilm film
  simulations and Sony looks; D-Log2 and D-Log also get DJI's own Rec.709 LUTs, and D-Log2 the twelve P4P looks.
  Rec.709 clips are graded as shot. A clip that hasn't been graded starts on OpenDRT Colorful, or on ACES 2.0 where
  its LUT isn't there (`DEFAULT_LOOKS` in color.mjs).
- **Exposure** in stops, **Temperature** in Kelvin (as if the camera had been set to it; it starts at the camera's
  own), **Tint** (+ magenta, − green), **Contrast** around 18% grey, **Saturation**. All of it happens in scene
  linear light before the look.
- **Deflicker** (under Light): **Off**, **Light** or **Strong**, for artificial light flickering at a shutter that
  doesn't match it, and exposure that jumps from frame to frame in timelapse-like shots. ffmpeg's `deflicker` scales
  each frame's brightness to the mean of it and the frames after it: 6 for Light, 12 for Strong (`mode=am`). Mains
  light at a mismatched shutter pulses every few frames (50 Hz light every 6 frames at 24 fps, every 3 at 30 or 60,
  every 12 at 48), and a window of whole pulses cancels them: 6 frames cancels 2-, 3- and 6-frame pulses, 12 also 4-
  and 12-frame ones. Light (a quarter second at 24 fps, a tenth at 60) suits handheld, where brightness that changes
  as the camera moves should stay; Strong, twice as long, suits tripod and timelapse shots, where nothing should. The
  mean, not the median: the window looks ahead, so a real change in light comes in as a ramp over it rather than a
  jump half a window early. A clip's last few frames, with less after them, are evened out less. It works on the
  graded picture, after the LUT (it scales brightness: right for Rec.709, where a change in light is close to a scale,
  wrong for log, where it's an offset), and only in renders: a film's trims and preview copies (below). The preview
  can't show it, as the panel says; **Export frame** reads the frames after the one on screen too, so the still is that
  frame of a render. Off, a grade has no `deflicker` field at all, so what was made before it stays current.
- Select several clips (⌘-click, shift-click, Select all or ⌘A) and a change sets that control on all of them. Copy grade /
  Paste copies a whole grade.
- **Split** and **Original** compare against the flat original; hold **B** to flash it. Space plays, ↑ ↓ change clip.
- The preview plays the original itself at full resolution (streamed off the card), so focus and detail are as shot.
  It is still 8-bit on screen, because Chrome hands video to WebGL at 8 bits even from a 10-bit file, so judge banding
  on a render. HLG clips play a 1280 px preview copy instead, so the browser can't tone-map them.
  **Full screen** (or **F**) gives the viewer and its transport the whole screen.
- **Export frame** (top right) saves the frame on screen, graded, as a full-size PNG in `Exported/`, from the 10-bit
  original (off the card, for a camera day) at 16-bit precision, not from the preview. A camera day can't export one
  while the camera is unplugged.
- **Settings** (the gear beside it): **Encode on** (GPU or CPU, remembered) says what encodes a film's trims and
  preview copies (below), and **Remake a film's preview copies after a regrade** (below).
- **⌘⌫** moves the selected clips to the Trash, each with the files beside it under the same name (the camera's
  `.LRF` proxy), as Finder would: a camera day's go to the card's own Trash, so Finder can put them back, and the
  space comes back when the Trash is emptied. Their grades and graded copies stay. More than ten at once asks for a
  second press; a clip that is exporting can't be trashed.

## How exports are encoded

What follows holds for trims (below), which are encoded as exports are, and for a whole clip's export, which only
`POST /api/export` asks for now (`{ "source", "names", "quality" }`; `POST /api/export/stop` drops the queue and stops
the clip in progress, leaving its previous export and record as they were).

Decoding, the LUT and the rest of the graph run on the CPU. The graded frames then go to the GPU's media engine
(`h264_videotoolbox`) or, when **Encode on** says CPU, to x264 (`-preset medium`), which encoded every export before
there was a choice. Both write the same file: 8-bit H.264 High tagged BT.709, every frame at the original's time, a key
frame every quarter second, the sound copied, `+faststart`.

| Quality | GPU | CPU |
| --- | --- | --- |
| 100% | constant quality: `-q:v` (`gpuQuality`) | `-crf 12` |
| 50-95% | `-b:v` that share of the original's video bitrate | `-b:v` the same, `-maxrate` half as much again |
| below 50% | the CPU's | `-b:v` the same, `-maxrate` half as much again |

`gpuQuality` is 90 up to 1080p and 88 above it, less 4 for each doubling of the frame rate past 25 fps (83 for 4K60),
and never below 78. Each value is the lowest that came out at least as close to the graded frames as CRF 12, by SSIM and
by PSNR, on all 16 Pocket 4P clips measured (1080p25, and 3K and 4K at 24 and 60 fps). The bitrate mode can't do
that, since CRF 12 comes to 25 Mbit/s on one clip and 350 on another. At 100% the GPU's file is 1.0 to 1.4 times the
size of the CPU's.

Below 100% both encoders come to that share of the original's bitrate. A GPU file can come out smaller when the picture
needs fewer bits than that. From 50% up the GPU's picture is within 2 VMAF of the CPU's at the same size, and its worst
frames are as good. Below 50% x264 keeps visibly more of a grainy picture (at 30%, 2 to 4 VMAF more on 3K and 4K), so
the CPU encodes those exports even when GPU is chosen.

A clip the GPU can't encode (no VideoToolbox in this ffmpeg, a size it doesn't take, an error midway) is encoded again on
the CPU from the start. For a trim or preview copy the status line says so and why, as do the server's log and its
record (`fallback`). A stopped export, or a full disk, isn't retried.

The GPU only encodes. Hardware decoding gave the same pixels on 10-bit HEVC, but it was no faster above 1080p, it decodes
ProRes differently, and on a damaged clip it silently drops the frames software conceals.

`exports.json` says what encoded each export: `encoder` is `gpu` or `cpu`, and exports made before there was a choice
have none (the CPU made them). This is only a record. It isn't part of the grade or its key, so switching encoders
leaves every export current, and only asking for it again makes one again.

## Base looks (`luts/`)

| Group | Files | From |
| --- | --- | --- |
| DJI | `dji/DJI OSMO Pocket 4P D-Log2 to Rec.709 [vivid] V1.0 size65.cube`, `… D-Log … V2.0 size33.cube` | DJI's own, listed on [dji.com/lut](https://www.dji.com/lut) (no HLG) |
| ACES | `<profile>-to-rec709-aces2.cube`, `…-aces1.cube` | `make_luts.py`, OpenColorIO's ACES configs |
| AgX | `agx/<profile>-<look>.cube` | `make_luts.py`, Blender's OpenColorIO config (needs Blender in /Applications) |
| ARRI, Fujifilm, Sony, OpenDRT | `<pack>/<profile>-<look>.cube` | `make_luts.py`, from the makers' LUTs in `vendor/<pack>/` (below) |
| P4P | `p4p/P4P_01_Neutral_size65.cube` … `P4P_12_Punch_…` | [Codebater/pocket4-luts](https://github.com/Codebater/pocket4-luts) (CC BY 4.0), D-Log2 only |
| Custom | `custom/<dlog2\|dlog\|hlg\|rec709>/*.cube` | your own; each shows up as a look for that profile |

```sh
uv run --with opencolorio --with numpy scripts/grade/make_luts.py "~/Library/Application Support/Grade/luts"
```

Other cameras' LUTs take their own log, so `make_luts.py` converts each profile's footage into it (through
ACES2065-1, exact for every curve and gamut involved) and runs the maker's LUT on that, unmodified. Missing packs are
skipped. Each `vendor/<pack>/SOURCE.txt` records its download:

| `vendor/` | Looks | Input | Download |
| --- | --- | --- | --- |
| `fujifilm/` | Provia, Velvia, Astia, Classic Chrome, Reala Ace, Pro Neg. Std, Classic Neg., Eterna, Eterna Bleach Bypass, Acros | F-Log2 / F-Gamut | [GFX ETERNA 55 3D-LUT v1.10](https://dl.fujifilm-x.com/support/lut/gfx-eterna-55-3d-lut-v110.zip), `65Grid/F-Log2/` (personal, noncommercial use; keep it out of git) |
| `arri/` | ALEXA 35 REVEAL, ALEXA Classic | LogC4, LogC3 EI800 | ARRI's LogC4 and LogC3 LUT packages (arri.com, Color › LUTs): the Rec709 D65 gamma 2.4 files |
| `sony/` | s709, Cool, Teal & orange, Vintage, Warm | S-Log3 / S-Gamut3.Cine | [s709Cubes.zip](https://www.sony.jp/ls-camera/knowledge/data/s709Cubes.zip), [NewCubes.zip](https://www.sony.jp/ls-camera/knowledge/data/NewCubes.zip) |
| `opendrt/` | Default, Colorful, Umbra | its own OCIO config | [OpenDRT v1.0.0 mini config](https://github.com/jedypod/open-display-transform/releases/tag/v1.0.0) (MIT), unzipped whole |

Every base takes the profile's own code values, read as limited range (the default; the P4P README's advice to read
full range lifts blacks). DJI's own LUTs agree: read as limited, D-Log2 and D-Log both put 18% grey at 0.414, and
P4P Neutral shares the D-Log2 tone curve exactly.

## How the preview stays honest

`color.mjs` is shared by the browser and the renders: a clip's grade becomes one LUT built by the same function in
both, sampled live on the GPU over a small proxy of the clip's own code values, and baked by ffmpeg from the
original. Deflicker is the one step outside the LUT: it needs the frames around each one, so only renders do it. On
startup the browser decodes a grey ramp encoded like the proxies and compares it with ffmpeg; a decoder that lands
more than 1.5 levels off gets corrected. `node scripts/check-grade.mjs` (not in CI; it needs WebGL; pass
`CHROMIUM_PATH` and optionally `SCREENSHOT_DIR`) grades a synthetic clip, has a trim of it made and exports a frame of
it, and checks both against the preview: mean 0.6 and 0.5 of 255, 95% within 2. It also sets Deflicker through the
panel, works the Settings menu, and checks that **Offload** opens This Mac in the composer.

## Into OpenFilm

A film is cut on its clips' preview copies and rendered from trims of the seconds it uses (`bun run film render` asks
for them), both below; neither goes in `~/Movies/Exported/`. Whole-clip exports made before stay there with their
records in `exports.json`, which the ledger still reads.

## For a film: preview copies while it's made, trims when it's rendered

A whole clip's export at full quality is several times the original's size (H.264 at 100%: 277 Mbit/s on the CPU and
418 on the GPU for 4K60, against the camera's 127). A film needs neither all of it nor all of that while it's being
made, so it can ask for less. Both kinds live in the cache, never in `Movies/Exported/`, and are found by the clip's
name (any case, with or without its extension) wherever the clip is: `Original/`, else the card. A clip
on neither, only in Cloudflare, isn't fetched: it's `missing`, and its `error` says to bring it back first with
`bun run grade bring <clip>`.

**Preview copies** are whole clips through their saved grade, deflicker and all, made small: 1920 on the long side
(either way up, never larger than the clip), 8-bit H.264 BT.709 at 12 Mbit/s on the GPU, a key frame every half second,
the sound copied as it was. The original's code values are made small first and then graded, where an export grades at
full size: twice as fast on 4K60 (1.2 to 1.3 times real time here), and within 56.8 dB of grading first. 12 Mbit/s came from
looking at 4K60 D-Log2 (stone under string lights: VMAF 95 against the graded frames, 92.5 at 8 Mbit/s) and 4K24
foliage walked through (81, and 70 at 8, which smeared the leaves). They're for judging a cut and its grade, not for
keeping: a 4K60 clip's is a tenth of its size, where its export at 100% on the GPU is three times it.

```sh
curl -X POST http://127.0.0.1:4777/api/previews -H 'X-Grade: 1' -H 'Content-Type: application/json' \
  -d '{"names": ["DJI_20261111172302_0286_D.MP4"]}'
curl 'http://127.0.0.1:4777/api/previews?names=DJI_20261111172302_0286_D.MP4,DJI_…'
```

Both answer for each name asked, under that name, `{ state, path, key, error }`: `state` is `ready`, `stale` (its clip
has been graded since: `path` is the copy as it was, `key` the grade it was made from), `queued`, `making`, `missing`
(none made: `error` says why when the clip isn't here, else it's null and a POST makes it) or `failed` (`error`).
`key` is the grade key the file at `path` was made from, as `exports.json` keys exports. Asking again remakes a stale
one, and leaves a ready one as it is. With **Remake a film's preview copies after a regrade** (in Settings,
`POST /api/previews/options {"autoRemake": true}`, off to begin with) a clip graded again has its preview copy made again
by itself once its grade has been still for five seconds.

**Trims** are full-quality exports of part of a clip, for a render:

```sh
curl -X POST http://127.0.0.1:4777/api/trims -H 'X-Grade: 1' -H 'Content-Type: application/json' \
  -d '{"trims": [{"name": "DJI_20261111172302_0286_D.MP4", "start": 12.4, "end": 15.1}]}'
curl 'http://127.0.0.1:4777/api/trims?id=<id>'
```

`start` and `end` are seconds in the original. Both answer `{ id, trims }`, each trim as asked, in order: `{ name,
start, end, state, path, actualStart, actualEnd, error }`, `state` one of `queued`, `making`, `ready`, `missing` (its clip
isn't here: `error` says where it is) or `failed`. A trim holds the frame on screen at `start` to the last frame that
starts before `end` (each to within half a millisecond, as times come rounded to it). `actualStart` and `actualEnd` are
those two frames' times in the original: the trim's own time 0 is `actualStart`, so `#t=a,b` in the original is
`#t=a−actualStart,b−actualStart` in the trim, and its picture lasts until a frame after `actualEnd`. Its video is
encoded as an export is, on what **Encode on** (Settings) says, at full quality unless the request says `"quality"` (10 to 100).
Its sound is AAC at 320 kbit/s in the `.mp4`, encoded again from the same sample as the first frame to the end of the
last, so an `<audio>` of the trim plays in step with its picture; a decoder that ignores the file's edit list plays up to
1023 samples of silence after that. It's graded from a tenth of a second before `start` and, for deflicker, which evens each
frame out with the ones after it, past `end`, and cut afterwards, so its frames are the whole export's. The file is
`trims/<clip>-<start ms>-<end ms>-<hash of the grade key, and the quality below 100>.mp4`, and an identical request,
with the clip graded the same, is answered with it as it is, even once the clip has gone from this Mac. The ids are
forgotten when the server restarts; asking again finds the same files.

One is made at a time, trims first. Neither starts while an export is going or waiting: an export asked for stops the
one being made, which goes back to the head of its queue and starts over once the exports are done. Each is checked for
room first, as Bring to Mac is (`GRADE_KEEP_FREE` stays free, with what exports, the card and Bring to Mac still have to
write), and a clip being made into either isn't offloaded meanwhile. Before each, those nobody has asked for in 30 days
go, as do files in their folders with no record that old. `/api/jobs` says how both queues stand (`previews` and
`trims`: `current` with its `progress`, `queued`, `failed`, `waiting` for the exports, and `autoRemake`), and so does the
status line.
