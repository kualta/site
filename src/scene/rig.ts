import packed from "@/assets/ku.bin?url";

export type Turn = [number, number, number, number];
export type Place = [number, number, number];

interface Bone {
  parent: number;
  offset: Place;
  /** the turn and place the meshes were fitted to */
  bind: number[];
}
interface Clip {
  name: string;
  frames: number;
  seconds: number;
  /** the row of its first frame */
  start: number;
}
export interface Body {
  bones: Bone[];
  clips: Map<string, Clip>;
  turns: Float32Array;
  hips: Float32Array;
  indices: Uint16Array;
  place: Int16Array;
  normal: Int8Array;
  ink: Uint8Array;
  held: Uint8Array;
  weights: Uint8Array;
}

/** Its bones, in the order scripts/bake-ku.mjs packs them. Left and right are its own. */
const MIDDLE = ["Hips", "Spine", "Chest", "Ribs", "Neck", "Head"] as const;
const SIDED = ["Shoulder", "Arm", "ForeArm", "Hand", "UpLeg", "Leg", "Foot", "Toes"] as const;
export type Side = "Left" | "Right";
export type BoneName = (typeof MIDDLE)[number] | `${Side}${(typeof SIDED)[number]}`;
const LIMBS = { Arm: ["Arm", "ForeArm", "Hand"], Leg: ["UpLeg", "Leg", "Foot"] } as const;
const NAMES: readonly BoneName[] = [
  ...MIDDLE,
  ...(["Left", "Right"] as const).flatMap((side) => SIDED.map((bone): BoneName => `${side}${bone}`)),
];
export const BONE = Object.fromEntries(NAMES.map((name, i) => [name, i])) as Record<BoneName, number>;

const METRES = 1 / 8192;

/** Undoes the bake's `steps`: each row was stored as its difference from the one before. */
function add(steps: Int16Array, width: number, scale: number): Float32Array {
  const sums = new Int16Array(steps);
  for (let i = width; i < sums.length; i++) sums[i] += sums[i - width];
  return Float32Array.from(sums, (value) => value * scale);
}

/** Its meshes and motions, packed by scripts/bake-ku.mjs. */
export async function loadKu(signal?: AbortSignal): Promise<Body> {
  const response = await fetch(packed, { signal });
  if (!response.ok || !response.body) throw new Error(`Ku did not load: ${response.status}`);
  const buffer = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const length = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
  const { vertices, indices, bones } = header as { vertices: number; indices: number; bones: Bone[] };
  let start = 0;
  const clips = new Map<string, Clip>();
  for (const clip of header.clips as Omit<Clip, "start">[]) {
    clips.set(clip.name, { ...clip, start });
    start += clip.frames;
  }
  let at = 4 + length;
  const take = <T>(
    Kind: { new (b: ArrayBuffer, o: number, n: number): T; BYTES_PER_ELEMENT: number },
    count: number,
  ): T => {
    const section = new Kind(buffer, at, count);
    at += count * Kind.BYTES_PER_ELEMENT;
    return section;
  };
  return {
    bones,
    clips,
    place: take(Int16Array, vertices * 3),
    indices: take(Uint16Array, indices),
    turns: add(take(Int16Array, start * bones.length * 3), bones.length * 3, 1 / 32767),
    hips: add(take(Int16Array, start * 3), 3, METRES),
    normal: take(Int8Array, vertices * 3),
    ink: take(Uint8Array, vertices),
    held: take(Uint8Array, vertices * 4),
    weights: take(Uint8Array, vertices * 4),
  };
}

export const NO_TURN: Turn = [0, 0, 0, 1];

/** The turn of `b`, then the turn of `a`. */
export const times = ([ax, ay, az, aw]: Turn, [bx, by, bz, bw]: Turn): Turn => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
];
export const back = ([x, y, z, w]: Turn): Turn => [-x, -y, -z, w];
export function rotate([x, y, z, w]: Turn, [a, b, c]: Place): Place {
  const u = 2 * (y * c - z * b);
  const v = 2 * (z * a - x * c);
  const t = 2 * (x * b - y * a);
  return [a + w * u + y * t - z * v, b + w * v + z * u - x * t, c + w * t + x * v - y * u];
}
/** A turn around a line of any length but nought. */
export function around(line: Place, angle: number): Turn {
  const s = Math.sin(angle / 2) / Math.hypot(...line);
  return [line[0] * s, line[1] * s, line[2] * s, Math.cos(angle / 2)];
}
export const plus = (a: Place, b: Place, t = 1): Place => [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t];
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const between = (a: Place, b: Place, t: number): Place => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
];
export const dot = (a: Place, b: Place) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Place, b: Place): Place => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const unit = (a: Place): Place => {
  const size = Math.hypot(...a) || 1;
  return [a[0] / size, a[1] / size, a[2] / size];
};
const even = (q: Turn): Turn => {
  const size = Math.hypot(...q) || 1;
  return [q[0] / size, q[1] / size, q[2] / size, q[3] / size];
};
/** The shortest turn from one direction to another, both of length one. */
export function arc(from: Place, to: Place): Turn {
  const line = cross(from, to);
  return even([...line, 1 + dot(from, to) + 1e-6]);
}
/** The line a turn goes around, as long as its angle. */
export function spin(q: Turn): Place {
  const near = q[3] < 0 ? -1 : 1;
  const size = Math.hypot(q[0], q[1], q[2]);
  const share = size < 1e-6 ? 0 : (2 * Math.atan2(size, q[3] * near) * near) / size;
  return [q[0] * share, q[1] * share, q[2] * share];
}
/** Part of a turn: all of it at 1, none at 0, and past it beyond either. */
export function part(q: Turn, t: number): Turn {
  const line = spin(q);
  const angle = Math.hypot(...line);
  return angle < 1e-6 ? NO_TURN : around(line, angle * t);
}
export const smooth = (t: number): number => t * t * (3 - 2 * t);
/** From 0 to 1 with no jolt at either end, the way a hand reaches for something. */
export const reach = (t: number): number => {
  const at = Math.min(Math.max(t, 0), 1);
  return at * at * at * (10 - 15 * at + 6 * at * at);
};
/** The way from one heading to another by the short way round. */
export const turnTo = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Something that follows a goal and has weight. `snap` is how eagerly; under 1, `damp` lets it swing past. */
export class Spring {
  at: number;
  speed = 0;
  constructor(at: number, private snap: number, private damp = 1) {
    this.at = at;
  }
  follow(goal: number, elapsed: number): number {
    // short steps keep a stiff spring steady when a frame is late
    for (let left = elapsed; left > 0; left -= 1 / 120) {
      const step = Math.min(left, 1 / 120);
      this.speed += ((goal - this.at) * this.snap * this.snap - 2 * this.damp * this.snap * this.speed) * step;
      this.at += this.speed * step;
    }
    return this.at;
  }
  set(at: number): void {
    this.at = at;
    this.speed = 0;
  }
}

/** Its joints at one moment: each bone's turn within its parent, and where its hips are. */
export interface Pose {
  turns: Turn[];
  hips: Place;
}
/** Where each bone ended up, in its own space or the world's. */
export interface Stance {
  turns: Turn[];
  places: Place[];
}

export class Skeleton {
  constructor(private body: Body) {}

  /** A moment of something recorded, which goes round and round. */
  sample(name: string, seconds: number): Pose {
    const { clips, turns, hips, bones } = this.body;
    const clip = clips.get(name) as Clip;
    const at = ((seconds / clip.seconds) % 1) * (clip.frames - 1);
    const low = Math.min(Math.floor(at), clip.frames - 2);
    const t = at - low;
    const row = clip.start + low;
    const read = (frame: number, b: number): Turn => {
      const from = (frame * bones.length + b) * 3;
      const [x, y, z] = [turns[from], turns[from + 1], turns[from + 2]];
      return [x, y, z, Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z))];
    };
    return {
      turns: bones.map((_, b) => {
        const [one, two] = [read(row, b), read(row + 1, b)];
        const near = one[0] * two[0] + one[1] * two[1] + one[2] * two[2] + one[3] * two[3] < 0 ? -1 : 1;
        return even([0, 1, 2, 3].map((k) => one[k] * (1 - t) * near + two[k] * t) as Turn);
      }),
      hips: [0, 1, 2].map((k) => mix(hips[row * 3 + k], hips[(row + 1) * 3 + k], t)) as Place,
    };
  }

  /**
   * Turns bones, and all that hangs from them, until each points the way it is told to, in its own space: x to its
   * left, y up and z ahead.
   */
  point(pose: Pose, directions: Partial<Record<BoneName, Place>>): void {
    const world: Turn[] = [];
    for (const [b, { parent }] of this.body.bones.entries()) {
      const over = parent < 0 ? NO_TURN : world[parent];
      let turn = times(over, pose.turns[b]);
      const to = directions[NAMES[b]];
      if (to) {
        turn = times(arc(rotate(turn, [0, 1, 0]), unit(to)), turn);
        pose.turns[b] = times(back(over), turn);
      }
      world[b] = turn;
    }
  }

  /** Turns bones a little further, each around lines in its own space, along with all that hangs from them. */
  lean(pose: Pose, by: Partial<Record<BoneName, Turn>>): void {
    const world: Turn[] = [];
    for (const [b, { parent }] of this.body.bones.entries()) {
      const over = parent < 0 ? NO_TURN : world[parent];
      let turn = times(over, pose.turns[b]);
      const more = by[NAMES[b]];
      if (more) {
        turn = times(more, turn);
        pose.turns[b] = times(back(over), turn);
      }
      world[b] = turn;
    }
  }

  stand({ turns, hips }: Pose): Stance {
    const stance: Stance = { turns: [], places: [] };
    for (const [b, { parent, offset }] of this.body.bones.entries()) {
      if (parent < 0) {
        stance.turns[b] = turns[b];
        stance.places[b] = [...hips];
      } else {
        stance.turns[b] = times(stance.turns[parent], turns[b]);
        stance.places[b] = plus(stance.places[parent], rotate(stance.turns[parent], offset));
      }
    }
    return stance;
  }

  /** Bends a limb until its wrist or ankle is at `goal`, with its middle towards `pole`, and turns its end by `hand`. */
  hold(pose: Pose, side: Side, limb: keyof typeof LIMBS, goal: Place, pole: Place, weight: number, hand?: Turn): void {
    if (weight <= 0) return;
    const { bones } = this.body;
    const [upper, lower, end] = LIMBS[limb].map((bone) => BONE[`${side}${bone}`]);
    const stance = this.stand(pose);
    const shoulder = stance.places[upper];
    const aim = between(stance.places[end], goal, weight);
    const [a, b] = [Math.hypot(...bones[lower].offset), Math.hypot(...bones[end].offset)];
    const line = plus(aim, shoulder, -1);
    const far = Math.min(Math.max(Math.hypot(...line), Math.abs(a - b) + 0.01), (a + b) * 0.995);
    const ahead = unit(line);
    const along = (a * a - b * b + far * far) / (2 * far);
    const out = Math.sqrt(Math.max(a * a - along * along, 0));
    const elbowNow = plus(stance.places[lower], shoulder, -1);
    const aside = between(elbowNow, pole, weight);
    const bend = unit(plus(aside, ahead, -dot(aside, ahead)));
    const elbow = plus(plus([0, 0, 0], ahead, along), bend, out);
    const over = stance.turns[bones[upper].parent];
    const upperTurn = times(arc(rotate(stance.turns[upper], [0, 1, 0]), unit(elbow)), stance.turns[upper]);
    const wrist = plus(plus([0, 0, 0], ahead, far), elbow, -1);
    const lowerNow = times(upperTurn, pose.turns[lower]);
    const lowerTurn = times(arc(rotate(lowerNow, [0, 1, 0]), unit(wrist)), lowerNow);
    pose.turns[upper] = times(back(over), upperTurn);
    pose.turns[lower] = times(back(upperTurn), lowerTurn);
    if (!hand) return;
    const held = times(lowerTurn, pose.turns[end]);
    const turned = times(part(times(hand, back(held)), weight), held);
    pose.turns[end] = times(back(lowerTurn), turned);
  }

  /** What the shader needs to move each bone's part of the meshes from the pose they were fitted to. */
  write(rows: Float32Array, { turns, places }: Stance): void {
    for (const [b, { bind }] of this.body.bones.entries()) {
      const [x, y, z, w] = times(turns[b], [-bind[0], -bind[1], -bind[2], bind[3]]);
      const [px, py, pz] = rotate([x, y, z, w], [bind[4], bind[5], bind[6]]);
      const [ox, oy, oz] = places[b];
      rows.set(
        [
          1 - 2 * (y * y + z * z),
          2 * (x * y - z * w),
          2 * (x * z + y * w),
          ox - px,
          2 * (x * y + z * w),
          1 - 2 * (x * x + z * z),
          2 * (y * z - x * w),
          oy - py,
          2 * (x * z - y * w),
          2 * (y * z + x * w),
          1 - 2 * (x * x + y * y),
          oz - pz,
        ],
        b * 12,
      );
    }
  }
}

/** The turn that points a bone along `ahead` with its front towards `front`: a hand's is its palm, a foot's its top. */
export function lay(ahead: Place, front: Place): Turn {
  const y = unit(ahead);
  const z = unit(plus(front, y, -dot(front, y)));
  const x = cross(y, z);
  // the matrix [x y z] as a quaternion
  const w = Math.sqrt(Math.max(0, 1 + x[0] + y[1] + z[2])) / 2;
  const a = (Math.sqrt(Math.max(0, 1 + x[0] - y[1] - z[2])) / 2) * Math.sign(y[2] - z[1] || 1);
  const b = (Math.sqrt(Math.max(0, 1 - x[0] + y[1] - z[2])) / 2) * Math.sign(z[0] - x[2] || 1);
  const c = (Math.sqrt(Math.max(0, 1 - x[0] - y[1] + z[2])) / 2) * Math.sign(x[1] - y[0] || 1);
  return even([a, b, c, w]);
}
