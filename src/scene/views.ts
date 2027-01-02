import { roomAround, roomAt } from "@/lib/site-map";

/**
 * What Ku is doing in a view. It lounges on the rock, reads along from it or floats over it; the piano, the parcel and
 * the throne each have a place of their own.
 */
export type Act = "lounge" | "read" | "float" | "piano" | "courier" | "throne";

type Pair = readonly [number, number];
type Triple = readonly [number, number, number];

/** A place on the hill where Ku spends its time. They are too far apart for one picture, so it is never seen leaving
    one for another: the camera goes, and there Ku is. */
export interface Spot {
  at: Pair;
  /** the way Ku faces: 0 is towards the camera, and more is to its right */
  face: number;
  /** what the camera centres on, when that is more than Ku */
  middle?: Pair;
}

export const SPOTS = {
  rock: { at: [0, 0], face: -0.62 },
  piano: { at: [15, 0], face: 1.95, middle: [15.75, -0.35] },
  path: { at: [30, 0], face: -0.3 },
  throne: { at: [-17, 0], face: -0.25 },
} satisfies Record<string, Spot>;

/** One place the camera can be: each room of the site's map looks out on the same valley from its own. */
export interface View {
  eye: Triple;
  /** how far the camera turns to the right, in radians */
  turn: number;
  /** where the horizon is on screen, from -1 at the bottom to 1 */
  level: number;
  /** how much the camera leans after the pointer, from 0 to 1 */
  lean: number;
  act: Act;
  spot: Spot;
}

interface Plan {
  spot: Spot;
  act: Act;
  /** how high the camera is, and how far back */
  high: number;
  back: number;
  turn?: number;
  level: number;
  /** where the spot is on screen, from -1 on the left to 1 */
  across?: number;
  lean?: number;
  /** how many metres to either side of it a narrow screen has to show */
  room?: number;
}

const { rock, piano, path, throne } = SPOTS;
const PLANS: Record<string, Plan> = {
  kualta: { spot: rock, act: "lounge", high: 1.9, back: 8, level: 0.06, across: 0.5 },
  projects: { spot: rock, act: "lounge", high: 2.2, back: 8.6, level: -0.06, turn: -0.12, across: 0.68 },
  contacts: { spot: rock, act: "float", high: 4.6, back: 11, level: -0.86, across: 0.56 },
  feed: { spot: rock, act: "read", high: 1.25, back: 7, level: 0.1, across: 0.72 },
  articles: { spot: rock, act: "read", high: 1.5, back: 7.6, level: 0.06, turn: 0.14, across: 0.74 },
  stories: { spot: rock, act: "read", high: 1.5, back: 8, level: 0.06, turn: -0.22, across: 0.7 },
  kaomoji: { spot: rock, act: "float", high: 5, back: 12, level: -0.8, turn: -0.2, across: 0.6 },
  music: { spot: piano, act: "piano", high: 2.1, back: 8.4, level: 0.27, room: 1.9, lean: 0 },
  sheet: { spot: piano, act: "piano", high: 9, back: 15, level: -1.02, room: 1.9, lean: 0 },
  join: { spot: path, act: "courier", high: 2.2, back: 10, level: -0.12, turn: 0.06, across: 0.56 },
  lost: { spot: throne, act: "throne", high: 1.9, back: 8.6, level: -0.06, turn: -0.05, across: 0.4 },
};

/** The view for an address, `wide` being half of what the camera sees across. What is off the map looks out from the
    middle of it, and only a dead end finds the throne. */
export function viewOf(address: string, wide: number, isSheet = false): View {
  const name = address === "/404" ? "lost" : roomAt(address)?.name ?? "kualta";
  const plan = PLANS[isSheet && name === "music" ? "sheet" : name] ?? PLANS.kualta;
  const { spot, act, high, back, turn = 0, level, across = 0, room = 1.2, lean = 1 } = plan;
  const [x, z] = spot.middle ?? spot.at;
  // on a phone there is no room beside what is being read, so Ku stays in the middle
  const aside = wide < 0.36 ? 0 : across * wide;
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  const ahead = Math.max(back / (cos - aside * sin), room / wide);
  return {
    act,
    spot,
    turn,
    level,
    lean,
    eye: [x - ahead * (sin + aside * cos), knoll(x, z) + high, z + ahead * (cos - aside * sin)],
  };
}

/** How far the scenery steps back from a page: out of sight, almost, behind reading. */
export function hushOf(address: string): "none" | "deep" {
  if (address === "/404") return "none";
  const room = roomAt(address)?.name;
  return !room || roomAround(address) || room === "kaomoji" || room === "stories" ? "deep" : "none";
}

/** The height of the hill; `knoll` in shaders.ts is the same. */
export function knoll(x: number, z: number): number {
  const far = Math.max(-z, 0);
  const t = Math.min(Math.max((far - 1) / 61, 0), 1);
  return -0.0016 * x * x - (z > 0 ? 0.01 * z * z : 0) - 17 * t * t * (3 - 2 * t);
}
