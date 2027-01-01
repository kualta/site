/**
 * Writes down which hand plays what and when in every score the player shows, for Ku to play along:
 *   bun scripts/bake-notes.mjs
 * The recordings are of these same scores, so a score's own clock is the recording's.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { importer, midi, Settings } from "@coderline/alphatab";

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
  const [right, left] = score.tracks[0].staves.map((staff) => partOf(masterBars, staff, toMs));
  parts[file.replace(/\.\w+$/, "")] = { beat: Math.round(toMs(QUARTER)), left, right };
  console.log(
    `${file}: ${left.length} left, ${right.length} right, ${Math.round(toMs(masterBars.at(-1).end) / 1000)}s`,
  );
}
writeFileSync(new URL("../src/data/notes.json", import.meta.url), `${JSON.stringify(parts)}\n`);
