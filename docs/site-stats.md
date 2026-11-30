# Site stats

The composer's Site tab (`post.kualta.dev/site`) shows who visited kualta.dev:
people apart from bots, the pages they opened, the videos they watched and for
how long, where they came from, and each visitor's own trail of pages.

## How a visit is recorded

Every page on the site loads `src/scripts/site-stats.ts`. It sends a beacon to
`kualta.dev/api/stats` when a page opens, and again when the page is hidden or
left, with how long it was visible, how far it was scrolled, whether it was
clicked, tapped, typed on or moused over, and how much of each video was played.
A video counts when it, or an element around it, carries
`data-stats-video="kind:rkey"` (`video`, `short` or `story`): the watch page,
the shorts feed and the story viewer do. Previews don't.

The Worker answers beacons before Astro runs (`src/worker.ts`), adds the place,
network and browser from the request, and hands the visit to the `SiteStats`
Durable Object (`src/lib/stats/durable.ts`), which keeps it in its own SQLite
database: no D1 reads or writes. A visitor is the browser's `live-visitor` id,
the same one the live count uses; a visitor signed in to Bluesky to comment is
shown by their handle.

## People, unsure, bots

`src/lib/stats/signals.ts` decides, per visitor:

- **Bot**: the user agent names a crawler or a script, or the browser is driven
  by automation (`navigator.webdriver`, headless Chrome, no languages, no
  screen); or it came from a cloud or hosting network and never touched a page.
- **Person**: it touched a page, from anywhere, VPNs included. iCloud Private
  Relay and WARP networks never count as cloud networks.
- **Unsure**: it never touched a page, from a home or mobile network: someone
  who glanced and left, or a quiet bot.

A verdict reached later applies to the visitor's earlier pages too. Crawlers
that don't run JavaScript never send a beacon, so they never appear at all.

The owner's own visits aren't counted: opening the Site tab marks the browser
with a `site-owner` cookie on `kualta.dev`, sent only with beacons.

## Limits

SQLite Durable Objects on the Workers Free plan share 100,000 rows written a
day across the account, with the activity cache. The stats object writes at
most 30,000 of them a day (about 2,500 page views); past that it stops counting
until midnight UTC and the tab says so. One network can send 240 beacons in
ten minutes. Each page view is about two Worker requests.

## Checking it

- `bun test src/lib/stats` runs the object's queries on a real SQLite.
- `node scripts/check-publisher.mjs` drives the tab against mocked stats
  (`scripts/browser-fixtures/site.mjs`, `scripts/check-publisher-site.mjs`).
- On the built Worker (`bun run build`, then
  `bunx wrangler dev --config dist/server/wrangler.json --port 8788`), open a
  page and read the object's SQLite under `.wrangler/state/v3/do/kualta-site-SiteStats/`.
