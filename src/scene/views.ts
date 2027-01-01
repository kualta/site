import { roomAround, roomAt } from "@/lib/site-map";

/** What Ku does once she gets to her place in a view. */
export type Act = "idle" | "sit" | "float" | "courier" | "throne";

/** One place the camera can be: each room of the site's map looks out on the same valley from its own. */
export interface View {
  eye: Place;
  /** how far the camera turns to the right, in radians */
  turn: number;
  /** where the horizon is on screen, from -1 at the bottom to 1 */
  level: number;
  /** Ku's place on the hill, and how high above it */
  spot: readonly [number, number];
  lift: number;
  act: Act;
  /** the way she faces at rest: 0 is towards the camera, and more is to its right */
  face: number;
}
type Place = readonly [number, number, number];

interface Plan extends Omit<View, "spot"> {
  /** where she is on screen, from -1 on the left to 1, and how far along the hill */
  across: number;
  along: number;
}

const plan = (
  eye: Place,
  turn: number,
  level: number,
  [across, along]: readonly [number, number],
  rest: Partial<Plan> = {},
): Plan => ({
  eye,
  turn,
  level,
  across,
  along,
  act: "idle",
  face: across * -0.6,
  lift: 0,
  ...rest,
});

const PLANS: Record<string, Plan> = {
  kualta: plan([0, 2.1, 10.6], 0, -0.1, [0, 0], { face: 0.25 }),
  projects: plan([-9, 2.3, 10.4], -0.08, -0.16, [0.72, 0]),
  music: plan([9, 2.4, 11.5], 0.1, -0.1, [0.39, 0]),
  contacts: plan([0, 4.6, 12], 0, -0.86, [0.56, 0], { act: "float", lift: 6 }),
  feed: plan([0, 1.15, 8.6], 0, 0.16, [0.74, 1.1], { act: "sit" }),
  kaomoji: plan([-9, 4.6, 12], -0.1, -0.8, [0.56, 0], { act: "float", lift: 5.8 }),
  join: plan([9, 2.2, 11], 0.08, -0.12, [0.58, 0.4], { act: "courier" }),
  stories: plan([-9, 1.3, 9], -0.1, 0.1, [0.7, 1], { act: "sit" }),
  articles: plan([9, 1.3, 9], 0.1, 0.1, [0.74, 1], { act: "sit" }),
  lost: plan([-3, 1.9, 8.8], -0.05, -0.06, [0.4, 0.4], { act: "throne" }),
};

/** The view for an address, `wide` being half of what the camera sees across. What is off the map looks out from the
    middle of it, and only a dead end finds the throne. */
export function viewOf(path: string, wide: number): View {
  const { across, along, ...view } = PLANS[path === "/404" ? "lost" : roomAt(path)?.name ?? "kualta"] ?? PLANS.kualta;
  // on a phone there is no room beside what is being read, so she stays in the middle
  const aside = wide < 0.36 ? 0 : across * wide;
  const [sin, cos] = [Math.sin(view.turn), Math.cos(view.turn)];
  const ahead = (view.eye[2] - along) / (cos - aside * sin);
  return { ...view, spot: [view.eye[0] + ahead * (sin + aside * cos), along] };
}

/** How far the scenery steps back from a page: a little behind the player, and almost out of sight behind reading. */
export function hushOf(path: string): "none" | "light" | "deep" {
  if (path === "/404") return "none";
  const room = roomAt(path)?.name;
  if (!room || roomAround(path) || room === "kaomoji" || room === "stories") return "deep";
  return room === "music" ? "light" : "none";
}

/** The height of the hill under her feet; `knoll` in shaders.ts is the same. */
export function knoll(x: number, z: number): number {
  const far = Math.max(-z, 0);
  const t = Math.min(Math.max((far - 1) / 61, 0), 1);
  return -0.0016 * x * x - (z > 0 ? 0.01 * z * z : 0) - 17 * t * t * (3 - 2 * t);
}
