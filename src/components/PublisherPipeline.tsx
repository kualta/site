import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Input } from "@/components/arc/input/input";
import { Select } from "@/components/arc/select/select";
import { Textarea } from "@/components/arc/textarea/textarea";
import { ArrowUpRightIcon, ImageIcon, PlusIcon, TrashIcon, VideoIcon } from "@/components/icons";
import {
  MAX_CONTENT_NOTES,
  MAX_CONTENT_TITLE,
  pieceLabel,
  stageNames,
  stages,
  type Content,
  type PiecePost,
  type Stage,
} from "@/lib/publisher/content";
import { dayLabel } from "@/lib/publisher/dates";
import { dayOf, type FootageLink, footageLine, type Ledger, linkedClips, pieceFootage } from "@/lib/publisher/ledger";
import { combined, metricValue, type Metric } from "@/lib/publisher/metrics";
import { platformNames } from "@/lib/publisher/presets";
import { previewSources, storedThumbnail } from "@/lib/publisher/preview";
import PlatformIcon from "./PlatformIcon";
import PublisherSteady from "./PublisherSteady";

type Props = {
  /** The switch to the tab's other view, which leads it. */
  viewSwitch?: ReactNode;
  request: (path: string, body?: unknown, method?: string) => Promise<any>;
  onError: (message: string) => void;
  /** Opens the composer for a piece, so the post it queues moves the piece to Posted. */
  onCompose: (id: string) => void;
  /** Where a posted piece's numbers are. */
  statsHref: (job: string) => string;
  /** Changes when the composer queues a post, which can move a piece to Posted. */
  postsVersion?: number;
};

const DAY = 86_400_000;
/** When a piece reached its stage, as the card says it. */
function since(at: number, now = Date.now()) {
  const days =
    Math.floor(new Date(now).setHours(0, 0, 0, 0) / DAY) - Math.floor(new Date(at).setHours(0, 0, 0, 0) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 14) return `${days} days ago`;
  return dayLabel(at, { now });
}
const newestFirst = (items: Content[]) => [...items].sort((a, b) => b.stage_at - a.stage_at);
const count = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
/** A column of counts added up across destinations, or null when none has been read. */
const total = (post: PiecePost, metric: Metric) =>
  combined(post.targets.map((target) => metricValue(target.metrics, metric)));
const statColumns: [Metric, string][] = [
  ["exposure", "Views"],
  ["likes", "Likes"],
  ["comments", "Comments"],
  ["shares", "Shares"],
];
const YOUTUBE_STILL = "https://i.ytimg.com/";

/** A piece's footage, as its card and editor say it: its film or day, then its clips, how many graded and at risk. */
function footageOf(link: FootageLink | undefined, ledger: Ledger | null): [string, string] | null {
  if (!link) return null;
  const clips = linkedClips(link, ledger);
  if (clips === null) return link.project ? [link.project, "not seen yet"] : null;
  return [link.project ?? dayName(link.day ?? ""), footageLine(clips)];
}
const dayName = (day: string) => dayLabel(day, { weekday: true });
/** The Footage choice of a piece with none: a select's value can't be empty. */
const NO_FOOTAGE = "none";
/** The value of the editor's Footage choice for a link, and back. */
const choiceOf = (link: FootageLink | undefined) => {
  if (link?.project) return `project:${link.project}`;
  if (link?.day) return `day:${link.day}`;
  return NO_FOOTAGE;
};
function linkOf(choice: string): FootageLink {
  if (choice.startsWith("project:")) return { project: choice.slice("project:".length) };
  if (choice.startsWith("day:")) return { day: choice.slice("day:".length) };
  return {};
}

/**
 * A piece on the board. Once posted it's its post's picture (kept thumbnail, cover, YouTube still or first upload,
 * whichever loads) with what it is over the top; until then, or without a picture, its title and notes.
 */
function Card({
  piece,
  footage,
  carried,
  onOpen,
  onDragStart,
  onDragEnd,
}: {
  piece: Content;
  /** Its footage in two lines, until it's posted. */
  footage: [string, string] | null;
  carried: boolean;
  onOpen: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const post = piece.post;
  const sources =
    post && piece.job_id
      ? previewSources(
          post,
          post.targets.filter((target) => !target.deleted).map((target) => target.url),
          piece.thumbnail !== null ? storedThumbnail(piece.job_id, piece.thumbnail) : null,
        )
      : [];
  const [failed, setFailed] = useState(0);
  const source = sources[failed];
  const next = () => setFailed((n) => n + 1);
  const views = post && total(post, "exposure");
  // A post whose every picture failed keeps its frame, so its column doesn't close up as they do.
  const Icon = post?.kind === "photo" ? ImageIcon : VideoIcon;
  let picture = sources.length ? (
    <span className="publisher-pipeline-blank">
      <Icon size={28} />
    </span>
  ) : null;
  if (source?.video) picture = <video src={source.src} preload="metadata" muted playsInline onError={next} />;
  else if (source)
    picture = (
      <img
        src={source.src}
        alt=""
        loading="lazy"
        draggable={false}
        onError={next}
        // YouTube answers a missing still with a 120×90 placeholder rather than an error.
        onLoad={(event) => {
          if (source.src.startsWith(YOUTUBE_STILL) && event.currentTarget.naturalWidth === 120) next();
        }}
      />
    );
  return (
    <li
      className="publisher-pipeline-card"
      data-picture={Boolean(picture) || undefined}
      data-kind={post?.kind}
      data-carried={carried || undefined}
    >
      <button
        type="button"
        className="publisher-raw publisher-pipeline-open"
        aria-haspopup="dialog"
        draggable
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          // Firefox starts a drag only with something to carry.
          event.dataTransfer.setData("text/plain", piece.title);
          onDragStart();
        }}
        onDragEnd={onDragEnd}
        onClick={onOpen}
      >
        {picture}
        <span className="publisher-pipeline-info">
          <strong>{pieceLabel(piece)}</strong>
          <small>
            <time dateTime={new Date(piece.stage_at).toISOString()}>{since(piece.stage_at)}</time>
            {views !== null && ` · ${compact.format(views)} views`}
          </small>
          {footage && !post && (
            <small className="publisher-pipeline-footage" title={footage.join(" · ")}>
              <span>{footage[0]}</span>
              <span className="publisher-hidden"> · </span>
              <span>{footage[1]}</span>
            </small>
          )}
        </span>
        {!picture && piece.notes && <span className="publisher-pipeline-notes">{piece.notes}</span>}
      </button>
    </li>
  );
}

/** Each destination a piece's post went out to, with its latest counts and a link to it there. */
function Stats({ post, href }: { post: PiecePost; href: string }) {
  const cell = (value: number | null) => (value === null ? "—" : count.format(value));
  return (
    <section className="publisher-pipeline-stats" aria-label="Stats">
      <div className="publisher-pipeline-stats-head">
        <h3>Stats</h3>
        <a href={href}>
          Analytics
          <ArrowUpRightIcon size={14} />
        </a>
      </div>
      {post.targets.length ? (
        <table>
          <thead>
            <tr>
              <th scope="col">Platform</th>
              {statColumns.map(([metric, name]) => (
                <th key={metric} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {post.targets.map((target) => {
              const name = (
                <>
                  <PlatformIcon platform={target.platform} size={14} />
                  {platformNames[target.platform]}
                </>
              );
              return (
                <tr key={target.id} data-deleted={target.deleted || undefined}>
                  <th scope="row">
                    {target.url ? (
                      <a href={target.url} target="_blank" rel="noreferrer">
                        {name}
                      </a>
                    ) : (
                      <span>{name}</span>
                    )}
                    {target.deleted && <small> · deleted</small>}
                  </th>
                  {statColumns.map(([metric]) => (
                    <td key={metric}>{cell(metricValue(target.metrics, metric))}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
          {post.targets.length > 1 && (
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                {statColumns.map(([metric]) => (
                  <td key={metric}>{cell(total(post, metric))}</td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      ) : (
        <p className="publisher-note">It isn't out anywhere.</p>
      )}
    </section>
  );
}

/** A piece's stats once posted, then its title, notes and stage, with ways to compose or delete it. */
function PieceEditor({
  piece,
  request,
  onError,
  onClose,
  onSaved,
  onDeleted,
  onCompose,
  statsHref,
  ledger,
  link,
  onLinked,
}: Pick<Props, "request" | "onError" | "statsHref" | "onCompose"> & {
  piece: Content;
  onClose: () => void;
  onSaved: (piece: Content) => void;
  onDeleted: (id: string) => void;
  /** The footage ledger, for the films and shoot days a piece can name; null until read. */
  ledger: Ledger | null;
  /** Its footage as the board shows it: what it's linked to, or the film with its number. */
  link: FootageLink | undefined;
  onLinked: (links: Record<string, FootageLink>) => void;
}) {
  // Closed, it leaves before it's taken away.
  const [shown, setShown] = useState(true);
  function close() {
    setShown(false);
    window.setTimeout(onClose, 200);
  }
  const [title, setTitle] = useState(piece.title);
  const [notes, setNotes] = useState(piece.notes);
  const [stage, setStage] = useState<Stage>(piece.stage);
  const [footage, setFootage] = useState(choiceOf(link));
  const [busy, setBusy] = useState(false);
  const edited = title.trim() !== piece.title || notes !== piece.notes || stage !== piece.stage;
  const relinked = footage !== choiceOf(link);
  const changed = edited || relinked;
  // Films newest first (their names start with a number), the one named kept even before the ledger has it; then
  // the days clips were shot on, newest first.
  const films = [...new Set([...Object.keys(ledger?.projects ?? {}), ...(link?.project ? [link.project] : [])])].sort(
    (a, b) => b.localeCompare(a),
  );
  const days = new Map<string, number>();
  for (const clip of Object.values(ledger?.clips ?? {})) {
    const day = dayOf(clip);
    if (day) days.set(day, (days.get(day) ?? 0) + 1);
  }
  if (link?.day && !days.has(link.day)) days.set(link.day, 0);
  /** Saves what changed; false when it couldn't. */
  async function save() {
    setBusy(true);
    onError("");
    try {
      if (edited) onSaved(await request(`content/${piece.id}`, { title, notes, stage }, "PATCH"));
      if (relinked) onLinked((await request(`footage/links/${piece.id}`, linkOf(footage), "PUT")).links);
      return true;
    } catch (error) {
      onError((error as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!confirm(`Delete “${piece.title}” from the pipeline? Its notes go with it. Any post it went out as stays.`))
      return;
    setBusy(true);
    onError("");
    try {
      await request(`content/${piece.id}`, undefined, "DELETE");
      onDeleted(piece.id);
      close();
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={shown} onOpenChange={(open) => !open && close()}>
      <DialogContent title={pieceLabel(piece)} className="publisher-editor">
        <form
          className="publisher publisher-layer"
          onSubmit={async (event) => {
            event.preventDefault();
            if (await save()) close();
          }}
        >
          {piece.post && piece.job_id && <Stats post={piece.post} href={statsHref(piece.job_id)} />}
          <div className="publisher-field">
            <Input
              label="Title"
              value={title}
              maxLength={MAX_CONTENT_TITLE}
              required
              disabled={busy}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="publisher-field">
            <Textarea
              label="Notes"
              value={notes}
              maxLength={MAX_CONTENT_NOTES}
              rows={8}
              disabled={busy}
              placeholder="Script, shots, links"
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
          <div className="publisher-field">
            <Select
              label="Stage"
              value={stage}
              disabled={busy}
              onValueChange={(value) => setStage(value as Stage)}
              options={stages.map((value) => ({ value, label: stageNames[value] }))}
            />
            {piece.job_id && (
              <small className="publisher-note publisher-field-note" data-unsaid={stage === "posted" || undefined}>
                Moving it lets go of the post it went out as, and its stats.
              </small>
            )}
          </div>
          <div className="publisher-field">
            <Select
              label="Footage"
              value={footage}
              disabled={busy}
              onValueChange={setFootage}
              options={[
                { value: NO_FOOTAGE, label: "None" },
                ...films.map((film) => ({ value: `project:${film}`, label: film })),
                ...[...days]
                  .sort(([a], [b]) => b.localeCompare(a))
                  .map(([day, clips]) => ({
                    value: `day:${day}`,
                    label: `${dayName(day)} · ${clips} ${clips === 1 ? "clip" : "clips"}`,
                  })),
              ]}
            />
            <small className="publisher-note publisher-field-note">
              {footageOf(linkOf(footage), ledger)?.join(" · ") ?? "\u00a0"}
            </small>
          </div>
          <div className="publisher-pipeline-editor-foot">
            <Button variant="danger" disabled={busy} onClick={() => void remove()}>
              <TrashIcon size={16} />
              Delete
            </Button>
            {/* Edits go with it, saved on the way. Only from Edit ready, and out of sight until then. */}
            <Button
              variant="secondary"
              data-unsaid={stage !== "edit" || undefined}
              disabled={busy || !title.trim()}
              onClick={async () => {
                if (await save()) onCompose(piece.id);
              }}
            >
              Compose
            </Button>
            <Button type="submit" className="publish-button" disabled={busy || !title.trim() || !changed}>
              <PublisherSteady among={["Saving…"]}>{busy ? "Saving…" : "Save"}</PublisherSteady>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function PublisherPipeline({ viewSwitch, request, onError, onCompose, statsHref, postsVersion }: Props) {
  const [items, setItems] = useState<Content[]>([]);
  const [loading, setLoading] = useState(true);
  const [idea, setIdea] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Content | null>(null);
  // Each opening is its own editor: one that's still leaving can't close the one opened after it.
  const [opened, setOpened] = useState(0);
  const newest = useRef(0);
  newest.current = opened;
  // The piece being dragged, and the column it's over that would take it.
  const [drag, setDrag] = useState<Content | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  // Only this page changes the pipeline, besides queueing a post; a tab shown again reads it once in case another
  // device did. Nothing polls, since every read counts against D1's daily cap.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new post is the trigger to read it again
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const result = await request("content");
        if (active) setItems(result.items);
      } catch (error) {
        if (active) onError((error as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const shown = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", shown);
    };
  }, [request, onError, postsVersion]);
  // Each piece's footage (a film or a shoot day) and the ledger saying how it stands; the board works without them, but
  // waits until they're read or can't be, so its cards are drawn once, as tall as they'll be.
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [links, setLinks] = useState<Record<string, FootageLink>>({});
  const [footageRead, setFootageRead] = useState(false);
  useEffect(() => {
    let active = true;
    const load = async () => {
      if (document.hidden) return;
      const [nextLedger, nextLinks] = await Promise.allSettled([
        request("footage/ledger") as Promise<Ledger>,
        request("footage/links") as Promise<{ links: Record<string, FootageLink> }>,
      ]);
      if (!active) return;
      if (nextLedger.status === "fulfilled") setLedger(nextLedger.value);
      if (nextLinks.status === "fulfilled") setLinks(nextLinks.value.links);
      setFootageRead(true);
    };
    void load();
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", load);
    };
  }, [request]);
  const put = (piece: Content) => setItems((list) => newestFirst([piece, ...list.filter((p) => p.id !== piece.id)]));
  async function add() {
    if (!idea.trim()) return;
    setAdding(true);
    onError("");
    try {
      put(await request("content", { title: idea }));
      setIdea("");
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setAdding(false);
    }
  }
  const shown = !loading && footageRead;
  function endDrag() {
    setDrag(null);
    setOver(null);
  }
  /** Moves a dropped piece to its new column at once, then saves it there; back where it was if that fails. */
  async function move(piece: Content, stage: Stage) {
    if (
      piece.job_id &&
      stage !== "posted" &&
      !confirm(`Move “${piece.title}” to ${stageNames[stage]}? It lets go of the post it went out as, and its stats.`)
    )
      return;
    put({ ...piece, stage, stage_at: Date.now(), ...(stage === "posted" ? {} : { job_id: null, post: null }) });
    onError("");
    try {
      put(await request(`content/${piece.id}`, { stage }, "PATCH"));
    } catch (error) {
      put(piece);
      onError((error as Error).message);
    }
  }
  return (
    <section className="publisher-pipeline" aria-label="Pipeline">
      <h1 className="publisher-hidden">Pipeline</h1>
      <div className="publisher-pipeline-toolbar">
        {viewSwitch}
        <form
          className="publisher-pipeline-new"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <input
            className="publisher-raw"
            aria-label="New idea"
            placeholder="New idea"
            value={idea}
            maxLength={MAX_CONTENT_TITLE}
            disabled={adding}
            onChange={(event) => setIdea(event.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={adding || !idea.trim()}>
            <PlusIcon size={16} />
            Add
          </Button>
        </form>
      </div>
      <div className="publisher-pipeline-board" aria-busy={!shown}>
        {stages.map((stage) => {
          const here = shown ? items.filter((piece) => piece.stage === stage) : [];
          const droppable = drag !== null && drag.stage !== stage;
          return (
            <section
              key={stage}
              className="publisher-pipeline-stage"
              aria-label={stageNames[stage]}
              data-droppable={droppable || undefined}
              data-drop={(droppable && over === stage) || undefined}
              onDragOver={(event) => {
                if (!droppable) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setOver(stage);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setOver((current) => (current === stage ? null : current));
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (drag && droppable) void move(drag, stage);
                endDrag();
              }}
            >
              <h2>
                {stageNames[stage]}
                {shown && <small>{here.length}</small>}
              </h2>
              {here.length > 0 && (
                <ul>
                  {here.map((piece) => (
                    <Card
                      key={`${piece.id}:${piece.job_id}`}
                      piece={piece}
                      footage={footageOf(pieceFootage(piece.number, links[piece.id], ledger), ledger)}
                      carried={drag?.id === piece.id}
                      onOpen={() => {
                        setEditing(piece);
                        setOpened((n) => n + 1);
                      }}
                      // After the browser has its picture of the card, so the picture isn't the faded original.
                      onDragStart={() => setTimeout(() => setDrag(piece))}
                      onDragEnd={endDrag}
                    />
                  ))}
                </ul>
              )}
              {shown && !here.length && <p className="publisher-pipeline-empty">{"\u00a0"}</p>}
            </section>
          );
        })}
      </div>
      {editing && (
        <PieceEditor
          key={opened}
          piece={editing}
          request={request}
          onError={onError}
          statsHref={statsHref}
          onCompose={onCompose}
          onClose={() => newest.current === opened && setEditing(null)}
          onSaved={put}
          onDeleted={(id) => setItems((list) => list.filter((piece) => piece.id !== id))}
          ledger={ledger}
          link={pieceFootage(editing.number, links[editing.id], ledger)}
          onLinked={setLinks}
        />
      )}
    </section>
  );
}
