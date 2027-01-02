/**
 * Writes down what each hand and foot does and when in every score the player shows, for Ku to play along:
 *   bun scripts/bake-notes.mjs
 * The recordings are of these same scores, so a score's own clock is the recording's.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { importer, midi, model, Settings } from "@coderline/alphatab";

const scores = new URL("../public/music/scores/", import.meta.url);
const QUARTER = 960;

/** One hand's part, as rows of [milliseconds since the row before, milliseconds held, ...keys]. */
function partOf(bars, staff, toMs) {
  const struck = new Map();
  for (const { masterBar, start } of bars)
    for (const voice of staff.bars[masterBar.index].voices)
      for (const beat of voice.beats)
        for (const note of beat.notes) {
          if (note.isTieDestination) continue;
          let ticks = beat.playbackDuration;
          for (let next = note.tieDestination; next; next = next.tieDestination) ticks += next.beat.playbackDuration;
          const at = Math.round(toMs(start + beat.playbackStart));
          const chord = struck.get(at) ?? { held: 0, keys: new Set() };
          chord.held = Math.max(chord.held, Math.round(toMs(ticks)));
          chord.keys.add(note.realValue);
          struck.set(at, chord);
        }
  let last = 0;
  return [...struck]
    .sort(([a], [b]) => a - b)
    .map(([at, { held, keys }]) => {
      const row = [at - last, held, ...[...keys].sort((a, b) => a - b)];
      last = at;
      return row;
    });
}

/** Spans as rows of [milliseconds since the one before began, milliseconds long]. */
function rowsOf(spans) {
  return spans.map(([from, to], i) => [from - (spans[i - 1]?.[0] ?? 0), to - from]);
}

/** When the sustain pedal is down, from each "Ped." to its star. */
function pedalOf(bars, staves, toMs) {
  const spans = [];
  let down;
  for (const { masterBar, start, end } of bars)
    for (const { pedalType, ratioPosition } of staves.flatMap((staff) => staff.bars[masterBar.index].sustainPedals)) {
      const at = Math.round(toMs(start + (end - start) * ratioPosition));
      if (pedalType === model.SustainPedalMarkerType.Down) down ??= at;
      if (pedalType !== model.SustainPedalMarkerType.Up || down === undefined) continue;
      spans.push([down, at]);
      down = undefined;
    }
  return rowsOf(spans);
}

/** When the music is marked as loud or as quiet as `isMeant` asks for. */
function spansOf(bars, staff, toMs, isMeant) {
  const spans = [];
  for (const { masterBar, start } of bars)
    for (const beat of staff.bars[masterBar.index].voices[0].beats) {
      if (!isMeant(beat.dynamics)) continue;
      const from = Math.round(toMs(start + beat.playbackStart));
      const to = Math.round(toMs(start + beat.playbackStart + beat.playbackDuration));
      const last = spans.at(-1);
      if (last && from - last[1] < 5) last[1] = to;
      else spans.push([from, to]);
    }
  return rowsOf(spans);
}

const parts = {};
for (const file of readdirSync(scores).sort()) {
  const settings = new Settings();
  const score = importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(readFileSync(new URL(file, scores))), settings);
  const generator = new midi.MidiFileGenerator(
    score,
    settings,
    new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()),
  );
  generator.generate();
  const { masterBars } = generator.tickLookup;
  if (masterBars.some(({ tempoChanges }) => tempoChanges.some(({ tempo }) => tempo !== score.tempo)))
    throw new Error(`${file} changes its tempo, which nothing here follows yet`);
  const toMs = (ticks) => (ticks / QUARTER) * (60_000 / score.tempo);
  const { staves } = score.tracks[0];
  const [right, left] = staves.map((staff) => partOf(masterBars, staff, toMs));
  const pedal = pedalOf(masterBars, staves, toMs);
  const quiet = spansOf(masterBars, staves[0], toMs, (mark) => mark <= model.DynamicValue.P);
  const loud = spansOf(
    masterBars,
    staves[0],
    toMs,
    (mark) => mark >= model.DynamicValue.FF && mark <= model.DynamicValue.FFF,
  );
  parts[file.replace(/\.\w+$/, "")] = { beat: toMs(QUARTER), left, right, pedal, quiet, loud };
  console.log(
    `${file}: ${left.length} left, ${right.length} right, ${pedal.length} pedal, ${quiet.length} quiet, ${
      loud.length
    } loud, ${Math.round(toMs(masterBars.at(-1).end) / 1000)}s`,
  );
}
writeFileSync(new URL("../src/data/notes.json", import.meta.url), `${JSON.stringify(parts)}\n`);
