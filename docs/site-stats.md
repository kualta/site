# Site stats

The composer's Site tab (`post.kualta.dev/site`) shows who visited kualta.dev:
people apart from bots, the pages they opened, the posts they read and for how
long, the videos they watched and the music they listened to, the projects they
clicked, which links they followed off site, where they came from, and each
visitor's own trail of pages.

## How a visit is recorded

Every page on the site loads `src/scripts/site-stats.ts`. It sends a beacon to
`kualta.dev/api/stats` when a page opens, and again when the page is hidden or
left, with how long it was visible and how long someone was at it, how far it
was scrolled, whether it was clicked, tapped, typed on or moused over, how much
of each video and track was played, and which links were clicked. What it
counts is tagged in the markup:

- `data-stats-media="kind:id"` on a player or around it: `video`, `short` and
  `story` by the Bluesky post's record key (the watch page, the shorts feed, the
  story viewer), and `track` by the record's slug (the music shelf's `<audio>`).
  Previews carry none.
- `data-stats-article` on a post's text, which makes the page a post.
- `data-stats-click="project:name"` on each of a project's links.

**Campaign tags.** The first page a tab opens sends where it came from: its
referrer, and `utm_source` (or `ref`, or `via`) from the address it arrived at,
with its `utm_medium` and `utm_content`. The view keeps those two, and a
visitor's trail shows them beside the source, as in "from bsky (social, post-1)".
Right after a page's opening beacon goes out, every `utm_` tag is taken out of
the address bar without a reload, keeping the other query parameters and the
fragment, so a shared or bookmarked link comes out clean. This runs on every
page that opens, including ones the client router swaps in.

**Outbound links** automatically counts clicks on HTTP and HTTPS links outside
the current host, kualta.dev and its subdomains, and the kualta.com aliases.
It keeps the destination's origin and path, dropping credentials, query strings
and fragments before sending. The table shows the top 25 destinations by clicks
with their unique visitors. Select one to see who clicked it, then open a
visitor to see the page they clicked from. A project's external link counts
once in Projects and once in Outbound links.

**Read time** counts while the page is in view and someone is at it: each pause
between two things they do (a scroll, a mouse move, a key, a tap) counts up to
half a minute, so a tab left open adds nothing. **A post is read** when the
reader got 90% of the way through its text after at least half a minute of read
time, or a quarter of its reading time at 238 words a minute if that's shorter
(`READ` in `src/lib/stats/durable.ts`). Skimming to the bottom doesn't count.

The music keeps playing from page to page, so a listen is spread over the views
it spanned; the Music table takes each listener's views of a track together.

The Worker answers beacons before Astro runs (`src/worker.ts`), adds the place,
network and browser from the request, and hands the visit to the `SiteStats`
Durable Object (`src/lib/stats/durable.ts`), which keeps it in its own SQLite
database: no D1 reads or writes. The object's schema is versioned in its `meta`
table, and `MIGRATIONS` brings an older database up to date when it starts. A
visitor is the browser's `live-visitor` id,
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
ten minutes. Each page view is about two Worker requests. A view keeps up to
20 distinct click targets across both tables. Destination addresses longer
than 300 characters after stripping the query and fragment are skipped.

## Checking it

- `bun test src/lib/stats` runs the object's queries on a real SQLite.
- `node scripts/check-publisher.mjs` drives the tab against mocked stats
  (`scripts/browser-fixtures/site.mjs`, `scripts/check-publisher-site.mjs`).
- On the built Worker (`bun run build`, then
  `bunx wrangler dev --config dist/server/wrangler.json --port 8788`), open a
  page and read the object's SQLite under `.wrangler/state/v3/do/kualta-site-SiteStats/`.
