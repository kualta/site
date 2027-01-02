import type { Side } from "./rig";
import { mix, reach, smooth } from "./rig";

/** One hand's part, as rows of [milliseconds since the row before, milliseconds held, ...keys]. */
type Part = readonly (readonly number[])[];
export interface Notes {
  /** milliseconds */
  beat: number;
  left: Part;
  right: Part;
}

/** The keyboard, in the space of whoever sits at it: how high the keys are and how far ahead a finger lands. */
export const KEYBOARD = { high: 0.965, ahead: 0.63, white: 0.0296 };

const WHITES = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
export const isBlack = (key: number): boolean => [1, 3, 6, 8, 10].includes(key % 12);
/** How far to its left a key is: the low ones are on that side. */
export function keyAt(key: number): number {
  const white = Math.floor(key / 12) * 7 + WHITES[key % 12] - 12;
  return (25.5 - white - (isBlack(key) ? 0.5 : 0)) * KEYBOARD.white;
}

interface Chord {
  at: number;
  until: number;
  keys: readonly number[];
  /** where the middle of the chord is */
  aim: number;
  /** where the hand is, which needn't go all the way for a note its fingers reach */
  palm: number;
}

/** A moment of one hand. */
export interface Touch {
  /** how far to its left the palm is, and the keys under it */
  palm: number;
  aim: number;
  /** how far over the keys it is raised, in metres; under nought it is pressing */
  high: number;
  /** 1 while it has nothing to play for a while, and lies in its lap */
  rest: number;
}

/** How far from the middle of the palm the fingers reach on their own. */
const SPAN = 0.075;
const AWAY = 1.5;

function readPart(part: Part): Chord[] {
  let clock = 0;
  let palm: number | undefined;
  return part.map(([since, held, ...keys]) => {
    clock += since;
    const places = keys.map(keyAt);
    const aim = (Math.min(...places) + Math.max(...places)) / 2;
    const reached = Math.min(Math.max(palm ?? aim, aim - SPAN), aim + SPAN);
    palm = mix(reached, aim, 0.6);
    return { at: clock / 1000, until: (clock + held) / 1000, keys, aim, palm };
  });
}

/** Follows a score, and knows where both hands are at any moment of it. */
export function readNotes({ beat, left, right }: Notes) {
  const parts: Record<Side, Chord[]> = { Left: readPart(left), Right: readPart(right) };

  /** The last chord struck by now, or -1 before the first. */
  function lastAt(chords: Chord[], seconds: number): number {
    let [low, high] = [0, chords.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (chords[middle].at <= seconds) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  }

  return {
    beat: beat / 1000,

    touch(side: Side, seconds: number): Touch {
      const chords = parts[side];
      const i = lastAt(chords, seconds);
      const [last, next] = [chords[i], chords[i + 1]];
      const from = last ?? next;
      const to = next ?? last;
      const gap = last && next ? next.at - last.at : 9;
      const way = Math.abs(to.palm - from.palm);
      // it sets off as late as it can and is over the keys a moment before they go down
      const travel = Math.min(gap * 0.86, 0.17 + way * 0.55);
      const gone = next ? reach((seconds - (next.at - 0.02 - travel)) / travel) : 0;
      let high = Math.sin(gone * Math.PI) * Math.min(way * 0.2, 0.07);
      // a hand with time to spare lifts before it falls, and it has fallen when the note sounds
      const early = Math.min(gap * 0.7, 0.32);
      const near = next ? Math.min(Math.max(1 - (next.at - seconds) / early, 0), 1) : 0;
      high += Math.min(gap, 0.6) * 0.17 * Math.sin(near ** 0.8 * Math.PI);
      if (last) {
        const struck = smooth(Math.min((seconds - last.at) / 0.05, 1));
        const released = smooth(Math.min(Math.max((seconds - last.until) / 0.16, 0), 1));
        high += (0.02 * released - 0.022 * struck * (1 - released)) * (1 - near);
      }
      const sinceLast = last ? seconds - last.until : AWAY;
      const untilNext = next ? next.at - seconds : AWAY;
      const isAway = (last ? sinceLast : 9) + (next ? untilNext : 9) > AWAY;
      const rest = isAway ? smooth(Math.min(Math.max((sinceLast - 0.35) / 0.8, 0), 1)) : 0;
      return {
        palm: mix(from.palm, to.palm, gone),
        aim: mix(from.aim, to.aim, gone),
        high,
        rest: rest * smooth(Math.min(Math.max((untilNext - 0.15) / 0.7, 0), 1)),
      };
    },

    /** How hard something was struck just now: 1 at the stroke of a full chord, and gone in a moment. */
    accent(seconds: number): number {
      return (["Left", "Right"] as const).reduce((sum, side) => {
        const last = parts[side][lastAt(parts[side], seconds)];
        return last ? sum + Math.min(last.keys.length / 4, 1) * 0.5 * Math.exp(-(seconds - last.at) * 9) : sum;
      }, 0);
    },
  };
}
export type Score = ReturnType<typeof readNotes>;
