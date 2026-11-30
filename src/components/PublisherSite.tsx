import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { CloseIcon, ExternalLinkIcon, VideoIcon } from "@/components/icons";
import {
  type Counts,
  type Filter,
  type SiteDashboard,
  type SiteVideo,
  type SiteView,
  type SiteVisitor,
  type Traffic,
  type VisitorDetail,
  readSiteView,
  siteDays,
  trafficVerdicts,
  traffics,
  verdictColors,
  verdictNames,
  writeSiteQuery,
  writeSiteView,
} from "@/lib/stats/dashboard";
import type { WatchKind } from "@/lib/stats/hit";
import type { Verdict } from "@/lib/stats/signals";

// Only this tab downloads the chart library, and the Worker never loads it.
const SiteChart = lazy(async () => {
  if (import.meta.env.SSR) throw new Error("The chart renders in the browser");
  return import("./PublisherSiteChart");
});

type Request = (path: string, body?: unknown) => Promise<any>;
type Props = {
  request: Request;
  /** The Site tab's query, which holds what it shows. */
  search: string;
  /** Opens another view: pushed for a visitor, replaced for a filter. */
  onNavigate: (search: string, replace?: boolean) => void;
};

const POLL = 60_000;
const whole = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, { style: "percent" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const regions = (() => {
  try {
    return new Intl.DisplayNames(undefined, { type: "region" });
  } catch {
    return null;
  }
})();
const trafficNames: Record<Traffic, string> = { people: "People", unsure: "Unsure", bots: "Bots", all: "All" };
const trafficNouns: Record<Traffic, [string, string]> = {
  people: ["person", "people"],
  unsure: ["unsure visitor", "unsure visitors"],
  bots: ["bot", "bots"],
  all: ["visitor", "visitors"],
};
const leftOutNames: Record<Verdict, [string, string]> = {
  person: ["person", "people"],
  unsure: ["unsure", "unsure"],
  bot: ["bot", "bots"],
};

/** Where the site's pages live: kualta.dev, or this server while developing. */
function siteOrigin() {
  if (typeof location === "undefined") return "https://kualta.dev";
  return location.hostname.endsWith("kualta.dev") ? "https://kualta.dev" : location.origin;
}
const countryName = (code: string | null) => {
  if (!code) return "Unknown";
  try {
    return regions?.of(code) ?? code;
  } catch {
    return code;
  }
};
/** "45s", "3m 20s", "1h 12m". */
function length(seconds: number) {
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return total % 60 ? `${minutes}m ${total % 60}s` : `${minutes}m`;
  return minutes % 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${Math.floor(minutes / 60)}h`;
}
/** "0:45", "12:03". */
function timecode(seconds: number) {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
function ago(at: number, now: number) {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
const plural = (count: number, [one, many]: [string, string]) => `${whole.format(count)} ${count === 1 ? one : many}`;
const sum = (counts: Counts, shown: Verdict[]) => shown.reduce((total, verdict) => total + counts[verdict], 0);

function deviceName(visitor: SiteVisitor) {
  const { os, device } = visitor;
  if (os === "iOS") return device === "tablet" ? "iPad" : "iPhone";
  if (os === "Android") return device === "tablet" ? "Android tablet" : "Android phone";
  if (os === "macOS") return "Mac";
  return os;
}
/** "@someone.bsky.social" when they signed in to comment, otherwise where they are. */
function visitorName(visitor: SiteVisitor) {
  if (visitor.bluesky) return `@${visitor.bluesky.replace(/^@/, "")}`;
  const place = [visitor.city, visitor.country ? countryName(visitor.country) : null].filter(Boolean).join(", ");
  return place || "Somewhere unknown";
}
/** "Safari on iPhone". */
function visitorBrowser(visitor: SiteVisitor) {
  const device = deviceName(visitor);
  if (visitor.browser && device) return `${visitor.browser} on ${device}`;
  return visitor.browser ?? device ?? "Unknown browser";
}
const verdictName: Record<Verdict, string> = { person: "Person", unsure: "Unsure", bot: "Bot" };
const kindNames: Record<WatchKind, string> = { video: "Video", short: "Short", story: "Story" };
/** "Bot · Google", "Person · VPN or cloud network". */
const verdictLine = (visitor: SiteVisitor) =>
  [verdictName[visitor.verdict], visitor.reason].filter(Boolean).join(" · ");
const videoLink = (video: { video: string; kind: string }) =>
  `${siteOrigin()}${video.kind === "story" ? "/stories" : `/videos/${video.video}`}`;
const videoName = (video: { video: string; title?: string; kind: string }) =>
  video.title ?? (video.kind === "story" ? "A story" : `Video ${video.video}`);

function filterTitle(filter: Filter | null, board: SiteDashboard | null) {
  if (!filter) return "Who visited";
  if (filter.kind === "page") return `Who opened ${filter.value}`;
  if (filter.kind === "source") return `Who came from ${filter.value}`;
  if (filter.kind === "country")
    return `Who visited from ${countryName(filter.value === "unknown" ? null : filter.value)}`;
  const video = board?.videos.find((item) => item.video === filter.value);
  return `Who watched ${video ? `“${videoName(video)}”` : "this video"}`;
}

function Block({ height }: { height: number }) {
  return <div className="publisher-skeleton" style={{ height }} />;
}

function Thumb({ video }: { video: Pick<SiteVideo, "thumbnail"> }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="publisher-site-thumb" aria-hidden="true">
      {video.thumbnail && !failed ? (
        <img src={video.thumbnail} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <VideoIcon size={14} />
      )}
    </span>
  );
}

/** A table row's first cell, which narrows the visitors list to it. */
function Pick({
  pressed,
  label,
  onPick,
  children,
}: { pressed: boolean; label: string; onPick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="publisher-site-pick" aria-pressed={pressed} aria-label={label} onClick={onPick}>
      {children}
    </button>
  );
}

function Timeline({ detail, now }: { detail: VisitorDetail; now: number }) {
  const { visitor } = detail;
  const watchesOf = new Map<string, VisitorDetail["watches"]>();
  for (const watch of detail.watches) watchesOf.set(watch.view, [...(watchesOf.get(watch.view) ?? []), watch]);
  const facts: [string, string | null][] = [
    ["Verdict", verdictLine(visitor)],
    ["First seen", dateTime.format(visitor.firstAt)],
    ["Last seen", `${dateTime.format(visitor.lastAt)} (${ago(visitor.lastAt, now)})`],
    ["Came from", visitor.source ?? "Direct, or no referrer"],
    // a city its region is named after, like Berlin, is said once
    ["Place", [...new Set([visitor.city, visitor.region, countryName(visitor.country)].filter(Boolean))].join(", ")],
    ["Network", visitor.network],
    ["Browser", visitorBrowser(visitor)],
    ["Language", visitor.language],
    ["Time zone", visitor.timezone],
    ["Screen", visitor.screen?.replace("x", " × ") ?? null],
  ];
  return (
    <div className="publisher-site-detail">
      <dl className="publisher-site-about">
        {facts
          .filter(([, value]) => value)
          .map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      <ol className="publisher-site-timeline" aria-label="Pages and videos, latest first">
        {detail.views.map((view) => (
          <li key={view.id}>
            <time dateTime={new Date(view.at).toISOString()}>{dateTime.format(view.at)}</time>
            <div>
              <a href={`${siteOrigin()}${view.path}`} target="_blank" rel="noreferrer">
                {view.path}
              </a>
              <span className="publisher-note">
                {[
                  view.seen ? `${length(view.seen / 1000)} on the page` : "Left at once",
                  view.depth ? `scrolled ${view.depth}%` : null,
                  view.source ? `from ${view.source}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {(watchesOf.get(view.id) ?? []).map((watch) => (
                <a
                  key={watch.video}
                  className="publisher-site-watch"
                  href={videoLink(watch)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Thumb video={watch} />
                  <span>
                    <strong>{videoName(watch)}</strong>
                    <small>
                      {watch.duration
                        ? `Saw ${timecode(watch.covered)} of ${timecode(watch.duration)} (${percent.format(
                            Math.min(watch.covered / watch.duration, 1),
                          )})`
                        : `Saw ${timecode(watch.covered)}`}
                      {watch.played > watch.covered + 1 ? `, ${length(watch.played)} played with replays` : ""}
                    </small>
                  </span>
                </a>
              ))}
            </div>
          </li>
        ))}
      </ol>
      {detail.views.length >= 300 && <p className="publisher-note">The latest 300 pages.</p>}
    </div>
  );
}

function VisitorRow({
  visitor,
  open,
  onToggle,
  detail,
  now,
  showVerdict,
}: {
  visitor: SiteVisitor;
  open: boolean;
  onToggle: () => void;
  detail: { data?: VisitorDetail; error?: string } | null;
  now: number;
  showVerdict: boolean;
}) {
  const activity = [
    plural(visitor.pages, ["page", "pages"]),
    visitor.videos ? plural(visitor.videos, ["video", "videos"]) : null,
    visitor.played ? `${length(visitor.played)} watched` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li data-open={open || undefined}>
      <button type="button" className="publisher-site-visitor" aria-expanded={open} onClick={onToggle}>
        <span className="publisher-site-who">
          <strong>{visitorName(visitor)}</strong>
          <small>
            {[
              visitorBrowser(visitor),
              visitor.source ? `from ${visitor.source}` : null,
              showVerdict || visitor.verdict !== "person" ? verdictLine(visitor) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
        <span className="publisher-site-did">
          {activity}
          {visitor.lastPath && <small>last on {visitor.lastPath}</small>}
        </span>
        <time
          className="publisher-site-when"
          dateTime={new Date(visitor.lastAt).toISOString()}
          title={dateTime.format(visitor.lastAt)}
        >
          {ago(visitor.lastAt, now)}
        </time>
      </button>
      {open && <VisitorPanel detail={detail} now={now} />}
    </li>
  );
}

/** An open visitor's pages, or why they can't be shown yet. */
function VisitorPanel({ detail, now }: { detail: { data?: VisitorDetail; error?: string } | null; now: number }) {
  if (detail?.data) return <Timeline detail={detail.data} now={now} />;
  if (detail?.error)
    return (
      <p className="publisher-note publisher-site-detail" role="alert">
        {detail.error}
      </p>
    );
  return (
    <div className="publisher-site-detail" role="status">
      <span className="publisher-hidden">Loading this visitor’s pages…</span>
      <Block height={120} />
    </div>
  );
}

/** A two-column table of what visitors share, each row narrowing the visitors list to it. */
function CountTable({
  heading,
  column,
  rows,
  empty,
}: {
  heading: string;
  column: string;
  rows: { key: string; name: string; visitors: number; pressed: boolean; label: string; onPick: () => void }[];
  empty: string;
}) {
  const id = `site-${heading.toLowerCase()}`;
  return (
    <section aria-labelledby={id}>
      <h2 id={id}>{heading}</h2>
      {rows.length ? (
        <div className="publisher-analytics-table">
          <table>
            <thead>
              <tr>
                <th scope="col">{column}</th>
                <th scope="col">Visitors</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">
                    <Pick pressed={row.pressed} label={row.label} onPick={row.onPick}>
                      {row.name}
                    </Pick>
                  </th>
                  <td>{whole.format(row.visitors)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="publisher-note">{empty}</p>
      )}
    </section>
  );
}

export default function PublisherSite({ request, search, onNavigate }: Props) {
  const view = readSiteView(search);
  const show = (change: Partial<SiteView>, push = false) => onNavigate(writeSiteView({ ...view, ...change }), !push);
  const shown = trafficVerdicts[view.traffic];
  const offset = -new Date().getTimezoneOffset();
  const key = writeSiteQuery({ days: view.days, traffic: view.traffic, filter: view.filter, offset, before: null });

  const [board, setBoard] = useState<{ key: string; data: SiteDashboard } | null>(null);
  const [extra, setExtra] = useState<{ key: string; visitors: SiteVisitor[]; next: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // biome-ignore lint/correctness/useExhaustiveDependencies: the view's query and a retry are the triggers; request never changes
  useEffect(() => {
    let live = true;
    const load = () =>
      request(`site?${key}`)
        .then((data: SiteDashboard) => {
          if (!live) return;
          setBoard({ key, data });
          setError(null);
          setNow(Date.now());
        })
        .catch((problem: Error) => live && setError(problem.message || "Couldn’t read the site’s stats"));
    void load();
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), POLL);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [key, attempt]);

  const [detail, setDetail] = useState<{ id: string; data?: VisitorDetail; error?: string } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the open visitor is the trigger; request never changes
  useEffect(() => {
    if (!view.visitor) return setDetail(null);
    let live = true;
    const id = view.visitor;
    setDetail((known) => (known?.id === id ? known : { id }));
    request(`site/visitor?id=${encodeURIComponent(id)}`)
      .then((data: VisitorDetail) => live && setDetail({ id, data }))
      .catch((problem: Error) => live && setDetail({ id, error: problem.message || "Couldn’t read this visitor" }));
    return () => {
      live = false;
    };
  }, [view.visitor]);

  const data = board?.data ?? null;
  const stale = Boolean(board) && board?.key !== key;
  const more = extra?.key === key ? extra : null;
  const visitors = [...(data?.visitors ?? []), ...(more?.visitors ?? [])];
  const next = more ? more.next : data?.next ?? null;
  async function loadMore() {
    if (!next) return;
    setLoadingMore(true);
    try {
      const page: SiteDashboard = await request(
        `site?${writeSiteQuery({ days: view.days, traffic: view.traffic, filter: view.filter, offset, before: next })}`,
      );
      setExtra({ key, visitors: [...(more?.visitors ?? []), ...page.visitors], next: page.next });
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }
  const pick = (filter: Filter) =>
    show({
      filter: view.filter?.kind === filter.kind && view.filter.value === filter.value ? null : filter,
      visitor: null,
    });
  const picked = (kind: Filter["kind"], value: string) => view.filter?.kind === kind && view.filter.value === value;

  const period = view.days === 1 ? "today" : `in the last ${view.days} days`;
  const full = data && data.budget.written >= data.budget.limit;
  let note: ReactNode = data ? `Updated ${clock.format(now)}` : "";
  if (error) note = error;
  else if (full) note = "Today’s limit is reached: visits until midnight UTC aren’t counted";

  let body: ReactNode;
  if (!data && error)
    body = (
      <div className="publisher-analytics-empty">
        <button type="button" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  else if (!data)
    body = (
      <div className="publisher-analytics-loading" role="status">
        <span className="publisher-hidden">Loading the site’s stats…</span>
        <Block height={420} />
        <Block height={240} />
      </div>
    );
  else {
    const total = sum(data.totals.visitors, shown);
    const counted = (verdict: Verdict) => plural(data.totals.visitors[verdict], leftOutNames[verdict]);
    // All of it says what it's made of; one kind says what was left out to show it.
    let breakdown = "";
    if (view.traffic === "all") breakdown = `: ${trafficVerdicts.all.map(counted).join(", ")}`;
    else {
      const leftOut = trafficVerdicts.all.filter(
        (verdict) => !shown.includes(verdict) && data.totals.visitors[verdict],
      );
      if (leftOut.length) breakdown = ` · ${leftOut.map(counted).join(" and ")} left out`;
    }
    const nobody = !sum(data.totals.visitors, trafficVerdicts.all);
    const empty = `No ${trafficNouns[view.traffic][1]} ${period}.`;
    body = (
      <>
        <section className="publisher-analytics-overview" aria-label="Visitors">
          <div className="publisher-heading">
            <h2>Visitors</h2>
          </div>
          <div className="publisher-analytics-total">
            <strong>{whole.format(total)}</strong>
            <span className="publisher-note">
              {trafficNouns[view.traffic][total === 1 ? 0 : 1]} {period}
              {breakdown}
            </span>
          </div>
          <figure
            className="publisher-analytics-trend"
            aria-label={`${trafficNames[view.traffic]} by ${view.days === 1 ? "hour" : "day"} ${period}`}
          >
            <div className="publisher-analytics-chart" aria-busy={stale}>
              {nobody ? (
                <div className="publisher-analytics-empty">
                  <p>No visits yet. Pages on kualta.dev report here as soon as someone opens one.</p>
                </div>
              ) : (
                <Suspense fallback={<Block height={260} />}>
                  <SiteChart series={data.series} shown={shown} hourly={view.days === 1} />
                </Suspense>
              )}
            </div>
            {shown.length > 1 && (
              <ul className="publisher-analytics-legend" aria-label="Key">
                {shown.map((verdict) => (
                  <li key={verdict}>
                    <span className="publisher-analytics-swatch" style={{ background: verdictColors[verdict] }} />
                    {verdictNames[verdict]}
                  </li>
                ))}
              </ul>
            )}
          </figure>
          <dl className="publisher-site-facts">
            <div>
              <dt>Page views</dt>
              <dd>{whole.format(sum(data.totals.views, shown))}</dd>
            </div>
            <div>
              <dt>Videos played</dt>
              <dd>{whole.format(data.watching.plays)}</dd>
            </div>
            <div>
              <dt>Watched by</dt>
              <dd>{plural(data.watching.viewers, trafficNouns[view.traffic])}</dd>
            </div>
            <div>
              <dt>Watch time</dt>
              <dd>{length(data.watching.played)}</dd>
            </div>
          </dl>
        </section>

        <div className="publisher-site-tables" aria-busy={stale}>
          <section aria-labelledby="site-pages">
            <h2 id="site-pages">Pages</h2>
            {data.pages.length ? (
              <div className="publisher-analytics-table">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Page</th>
                      <th scope="col">Views</th>
                      <th scope="col">Visitors</th>
                      <th scope="col">Avg. time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pages.map((page) => (
                      <tr key={page.path}>
                        <th scope="row">
                          <Pick
                            pressed={picked("page", page.path)}
                            label={`Who opened ${page.path}`}
                            onPick={() => pick({ kind: "page", value: page.path })}
                          >
                            {page.path}
                          </Pick>
                        </th>
                        <td>{whole.format(page.views)}</td>
                        <td>{whole.format(page.visitors)}</td>
                        <td>{page.seen ? length(page.seen / 1000) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="publisher-note">{empty}</p>
            )}
          </section>
          <section aria-labelledby="site-videos">
            <h2 id="site-videos">Videos</h2>
            {data.videos.length ? (
              <div className="publisher-analytics-table">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Video</th>
                      <th scope="col">Viewers</th>
                      <th scope="col" data-minor>
                        Watched
                      </th>
                      <th scope="col" title="How much of the video each play saw, on average">
                        Avg. seen
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.videos.map((video) => (
                      <tr key={video.video}>
                        <th scope="row">
                          <Pick
                            pressed={picked("video", video.video)}
                            label={`Who watched ${videoName(video)}`}
                            onPick={() => pick({ kind: "video", value: video.video })}
                          >
                            <Thumb video={video} />
                            <span>
                              {videoName(video)}
                              <small>
                                {kindNames[video.kind]} · {plural(video.plays, ["play", "plays"])}
                              </small>
                            </span>
                          </Pick>
                        </th>
                        <td>{whole.format(video.viewers)}</td>
                        <td data-minor>{length(video.played)}</td>
                        <td>{video.completion === null ? "—" : percent.format(video.completion)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="publisher-note">No videos played {period}.</p>
            )}
          </section>
          <CountTable
            heading="Sources"
            column="Came from"
            empty={`Nobody came from another site ${period}.`}
            rows={data.sources.map(({ value, visitors }) => ({
              key: value,
              name: value,
              visitors,
              pressed: picked("source", value),
              label: `Who came from ${value}`,
              onPick: () => pick({ kind: "source", value }),
            }))}
          />
          <CountTable
            heading="Countries"
            column="Country"
            empty={empty}
            rows={data.countries.map(({ value, visitors }) => {
              // visitors with no country are filtered as "unknown"
              const filter = value || "unknown";
              return {
                key: filter,
                name: countryName(value || null),
                visitors,
                pressed: picked("country", filter),
                label: `Who visited from ${countryName(value || null)}`,
                onPick: () => pick({ kind: "country", value: filter }),
              };
            })}
          />
        </div>

        <section className="publisher-site-visitors" aria-labelledby="site-who" aria-busy={stale}>
          <div className="publisher-heading">
            <h2 id="site-who">{filterTitle(view.filter, data)}</h2>
            {view.filter && (
              <button type="button" onClick={() => show({ filter: null, visitor: null })}>
                <CloseIcon size={14} /> Everyone
              </button>
            )}
          </div>
          {visitors.length ? (
            <ul className="publisher-site-people">
              {visitors.map((visitor) => (
                <VisitorRow
                  key={visitor.id}
                  visitor={visitor}
                  open={view.visitor === visitor.id}
                  onToggle={() => show({ visitor: view.visitor === visitor.id ? null : visitor.id }, true)}
                  detail={detail?.id === visitor.id ? detail : null}
                  now={now}
                  showVerdict={view.traffic === "all"}
                />
              ))}
            </ul>
          ) : (
            <p className="publisher-analytics-empty">{empty}</p>
          )}
          {next && (
            <button
              type="button"
              className="publisher-site-more"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore ? "Loading…" : "More visitors"}
            </button>
          )}
          <p className="publisher-note publisher-site-footnote">
            A visitor is a person once they click, tap, type or move the mouse on a page. Crawlers that name themselves
            and automated browsers are bots, and so is anyone on a cloud network who never touched a page. Your own
            visits from browsers that opened this tab aren’t counted.{" "}
            <a href={siteOrigin()} target="_blank" rel="noreferrer">
              kualta.dev <ExternalLinkIcon size={12} />
            </a>
          </p>
        </section>
      </>
    );
  }

  return (
    <section className="publisher-analytics publisher-site" aria-label="Site stats">
      <h1 className="publisher-hidden">Site</h1>
      <div className="publisher-analytics-toolbar">
        <div className="publisher-analytics-view" role="group" aria-label="Traffic">
          {traffics.map((traffic) => (
            <button
              key={traffic}
              type="button"
              aria-pressed={view.traffic === traffic}
              onClick={() => show({ traffic, visitor: null })}
            >
              {trafficNames[traffic]}
            </button>
          ))}
        </div>
        <span
          className="publisher-note publisher-analytics-updated"
          role={error || full ? "alert" : undefined}
          data-problem={error || full ? "" : undefined}
        >
          {note}
        </span>
        <div className="publisher-analytics-view" role="group" aria-label="Period">
          {siteDays.map((days) => (
            <button key={days} type="button" aria-pressed={view.days === days} onClick={() => show({ days })}>
              {days === 1 ? "Today" : `${days}d`}
            </button>
          ))}
        </div>
      </div>
      {body}
    </section>
  );
}
