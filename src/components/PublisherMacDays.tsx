import { useState } from "react";
import { filmLabel, filmParts } from "@/lib/publisher/archive-view";
import { dayLabel } from "@/lib/publisher/dates";
import { dayOf, filmsByClip, type Ledger } from "@/lib/publisher/ledger";
import { type DayKept, dayKept, type Heard, type KeepAsk, type MacDay, pending } from "@/lib/publisher/mac";

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;
const clips = (count: number) => `${count} ${count === 1 ? "clip" : "clips"}`;
const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;
/** A shoot day as the footage table heads it: "Sun 22 Nov", with its year when it isn't this one. */
const labelOf = (day: string) => (day ? dayLabel(day, { weekday: true }) : "Date unknown");

/** The films each shoot day's clips are in, by the day, from the ledger. */
export function filmsByDay(ledger: Ledger | null) {
  const byDay = new Map<string, Set<string>>();
  if (!ledger) return byDay;
  for (const [key, films] of filmsByClip(ledger)) {
    const clip = ledger.clips[key];
    if (!clip) continue;
    const day = dayOf(clip);
    const known = byDay.get(day) ?? new Set<string>();
    for (const film of films) known.add(film);
    byDay.set(day, known);
  }
  return byDay;
}
/** A day's films in a few words: one by its name, several by their numbers; and each by name, for its tooltip. */
function filmsText(films: Set<string> | undefined) {
  const names = [...(films ?? [])].sort();
  if (!names.length) return { text: "—" };
  if (names.length === 1) return { text: filmLabel(names[0]) };
  return {
    text: names.map((name) => filmParts(name).number ?? name).join(", "),
    title: names.map(filmLabel).join("\n"),
  };
}

/** What a day shows for how it's kept: as asked while that's on its way, else as the Mac says. */
export function keptText(day: MacDay, { now, asked }: { now: DayKept; asked: DayKept }) {
  if (asked !== now) return asked === "kept" ? "Keeping…" : "Letting go…";
  if (now === "kept") return "Kept on this Mac";
  if (now === "some") return `${clips(day.keptClips.length)} kept`;
  return "Goes to the cloud";
}

/**
 * The shoot days on the Mac and the card, newest first, each with its clips, the films that use them, and whether it's
 * kept on this Mac or goes to the cloud when Mac → Cloud runs. One is kept or let go by its own button; several by
 * ticking them and the buttons above. A change goes to the Mac as Start and Pause do, and is said as on its way until the
 * Mac's report says it's taken.
 */
export function MacDays({
  list,
  ask,
  heard,
  ledger,
  busy = false,
  trouble = null,
  onKeep = () => {},
}: {
  /** The days as the Mac last said them; null without a report. */
  list: MacDay[] | null;
  /** The last change asked, and what the Mac has taken of it. */
  ask: KeepAsk | undefined;
  heard: Heard | null | undefined;
  ledger: Ledger | null;
  /** A change on its way to the site. */
  busy?: boolean;
  /** Why asking for one failed. */
  trouble?: string | null;
  onKeep?: (days: string[], keep: boolean) => void;
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  const shown = list ?? [];
  // A day the Mac no longer lists can't stay ticked.
  const chosen = ticked.filter((day) => shown.some((one) => one.day === day));
  const waiting = pending(ask, heard);
  const films = filmsByDay(ledger);
  const rows = shown.map((day) => ({ day, state: dayKept(day, waiting) }));
  const toChange = rows.filter(({ state }) => state.now !== state.asked).length;
  const refused = heard?.error && ask?.at === heard.at ? `Couldn't change what's kept: ${heard.error}` : null;
  let status = "";
  if (chosen.length) status = `${days(chosen.length)} selected`;
  else if (toChange) status = `${days(toChange)} on the way to the Mac`;
  const problem = trouble ?? refused;
  const change = (picked: string[], keep: boolean) => {
    onKeep(picked, keep);
    setTicked([]);
  };
  const tick = (day: string, on: boolean) =>
    setTicked((was) => (on ? [...new Set([...was, day])] : was.filter((one) => one !== day)));
  const all = shown.length > 0 && chosen.length === shown.length;
  // Without a date a day can't be kept whole: its clips kept by name can only be let go.
  const keepable = chosen.filter((day) => day !== "");
  return (
    <div className="publisher-mac-days" role="group" aria-labelledby="publisher-mac-days-title">
      <div className="publisher-mac-days-head">
        <h3 id="publisher-mac-days-title">Shoot days</h3>
        <p role="status" data-tone={problem ? "bad" : undefined} title={problem ?? (status || undefined)}>
          {problem ?? (status || " ")}
        </p>
        <button type="button" disabled={!list || busy || !keepable.length} onClick={() => change(keepable, true)}>
          Keep on this Mac
        </button>
        <button type="button" disabled={!list || busy || !chosen.length} onClick={() => change(chosen, false)}>
          Let go to the cloud
        </button>
      </div>
      <p className="publisher-note">
        A day not kept goes to the cloud while Mac → Cloud is on, and leaves this Mac once it's safe there. Kept days
        stay here.
      </p>
      <ul className="publisher-mac-days-list">
        <li className="publisher-mac-days-row" data-head="">
          <input
            type="checkbox"
            aria-label="Select every day"
            checked={all}
            disabled={!shown.length}
            onChange={(event) => setTicked(event.target.checked ? shown.map((day) => day.day) : [])}
          />
          <span aria-hidden="true">Day</span>
          <span aria-hidden="true">On this Mac</span>
          <span aria-hidden="true" className="card">
            On the card
          </span>
          <span aria-hidden="true" className="films">
            Films
          </span>
          <span aria-hidden="true">Offload</span>
        </li>
        {rows.map(({ day, state }) => {
          const label = labelOf(day.day);
          const film = filmsText(films.get(day.day));
          const keeps = state.asked === "none";
          return (
            <li
              key={day.day}
              className="publisher-mac-days-row"
              data-kept={state.asked}
              data-moving={state.asked !== state.now || undefined}
            >
              <input
                type="checkbox"
                aria-label={`Select ${label}`}
                checked={chosen.includes(day.day)}
                onChange={(event) => tick(day.day, event.target.checked)}
              />
              <span>{label}</span>
              <span data-empty={day.clips ? undefined : ""}>
                {day.clips ? `${clips(day.clips)} · ${gb(day.bytes)}` : "—"}
              </span>
              {/* Said "on the card" where the columns aren't headed. */}
              <span className="card" data-empty={day.camera.clips ? undefined : ""}>
                {day.camera.clips ? `${clips(day.camera.clips)} · ${gb(day.camera.bytes)}` : "—"}
                <span className="publisher-mac-days-where"> on the card</span>
              </span>
              <span className="films" title={film.title} data-empty={film.text === "—" ? "" : undefined}>
                {film.text}
              </span>
              <span className="kept" title={state.asked === "some" ? day.keptClips.join("\n") : undefined}>
                {keptText(day, state)}
              </span>
              <button
                type="button"
                disabled={busy || (keeps && !day.day)}
                aria-label={keeps ? `Keep ${label} on this Mac` : `Let go of ${label}`}
                onClick={() => onKeep([day.day], keeps)}
              >
                {keeps ? "Keep" : "Let go"}
              </button>
            </li>
          );
        })}
        {/* A line whatever it says, so the list doesn't move when the Mac's word comes. */}
        {!shown.length && (
          <li className="publisher-mac-days-row" data-none="">
            <span>{list ? "No shoot days on this Mac or the card" : "\u00a0"}</span>
          </li>
        )}
      </ul>
    </div>
  );
}
