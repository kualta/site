import packed from "@/assets/ku.bin?url";
import { knoll, type View } from "./views";

interface Bone {
  parent: number;
  offset: number[];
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

interface Body {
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

const METRES = 1 / 8192;
const HEAD = 5;
const NECK = 4;
const TRICKS = ["FlipF", "Jump"] as const;

/** Undoes the bake's `steps`: each row was stored as its difference from the one before. */
function add(steps: Int16Array, width: number, scale: number): Float32Array {
  const sums = new Int16Array(steps);
  for (let i = width; i < sums.length; i++) sums[i] += sums[i - width];
  return Float32Array.from(sums, (value) => value * scale);
}

/** Her meshes and motions, packed by scripts/bake-ku.mjs. */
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

type Turn = [number, number, number, number];
type Place = [number, number, number];

const times = ([ax, ay, az, aw]: Turn, [bx, by, bz, bw]: Turn): Turn => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
];
function rotate([x, y, z, w]: Turn, [a, b, c]: Place): Place {
  const u = 2 * (y * c - z * b);
  const v = 2 * (z * a - x * c);
  const t = 2 * (x * b - y * a);
  return [a + w * u + y * t - z * v, b + w * v + z * u - x * t, c + w * t + x * v - y * u];
}
const about = (axis: 0 | 1 | 2, angle: number): Turn => {
  const turn: Turn = [0, 0, 0, Math.cos(angle / 2)];
  turn[axis] = Math.sin(angle / 2);
  return turn;
};
/** Halfway turns by the short way round, straight and then made even: close enough between near poses. */
function blend(a: Float32Array, b: Float32Array, t: number): void {
  for (let i = 0; i < a.length; i += 4) {
    const near = a[i] * b[i] + a[i + 1] * b[i + 1] + a[i + 2] * b[i + 2] + a[i + 3] * b[i + 3] < 0 ? -1 : 1;
    let size = 0;
    for (let k = i; k < i + 4; k++) {
      b[k] = a[k] * (1 - t) * near + b[k] * t;
      size += b[k] * b[k];
    }
    size = Math.sqrt(size);
    for (let k = i; k < i + 4; k++) b[k] /= size;
  }
}
const smooth = (t: number) => t * t * (3 - 2 * t);
const turnTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Brings Ku to life: she runs to her place in each view, idles there, and answers to a click. */
export function animateKu(body: Body, first: View) {
  const { bones, clips, turns, hips } = body;
  const rows = new Float32Array(bones.length * 12);
  let pose = new Float32Array(bones.length * 4);
  const last = new Float32Array(bones.length * 4);
  const hip: Place = [0, 0, 0];
  const lastHip: Place = [0, 0, 0];
  const worldTurns: Turn[] = bones.map(() => [0, 0, 0, 1]);
  const worldPlaces: Place[] = bones.map(() => [0, 0, 0]);

  let clip = "";
  let time = 0;
  let rate = 1;
  let once = false;
  let fade = 1;
  let fadeFor = 0.2;
  const feet: Place = [first.spot[0], 0, first.spot[1]];
  let lift = first.lift;
  let rising = 0;
  let yaw = first.face + first.turn;
  let spin = 0;
  let tricks = 0;
  const look = { x: 0, y: 0 };
  let goal = first;

  function play(name: string, { over = 0.22, speed = 1, isOnce = false } = {}): void {
    rate = speed;
    if (clip === name) return;
    last.set(pose);
    for (let i = 0; i < 3; i++) lastHip[i] = hip[i];
    fade = clip ? 0 : 1;
    fadeFor = over;
    clip = clips.has(name) ? name : "Idle";
    time = 0;
    once = isOnce;
  }

  const restOf = (act: View["act"]): string =>
    ({
      idle: "Idle",
      sit: "MeditationSittingLoop",
      float: "MeditationSittingLoop",
      courier: "Courier",
      throne: "Throne",
    })[act];

  function sample(): void {
    const { start, frames, seconds } = clips.get(clip) as Clip;
    const at = (once ? Math.min(time / seconds, 1) : (time / seconds) % 1) * (frames - 1);
    const low = Math.min(Math.floor(at), frames - 2);
    const t = at - low;
    for (const [row, into] of [
      [start + low, pose],
      [start + low + 1, next],
    ] as const)
      for (let b = 0; b < bones.length; b++) {
        const from = (row * bones.length + b) * 3;
        const [x, y, z] = [turns[from], turns[from + 1], turns[from + 2]];
        into.set([x, y, z, Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z))], b * 4);
      }
    blend(pose, next, t);
    [pose, next] = [next, pose];
    for (let i = 0; i < 3; i++) hip[i] = hips[(start + low) * 3 + i] * (1 - t) + hips[(start + low + 1) * 3 + i] * t;
    // she goes where her feet are sent, not where the recording wandered
    if (clip === "RunF" || clip === "FlipF" || clip === "Jump") hip[2] = 0;
    if (fade < 1) {
      const t2 = smooth(fade);
      blend(last, pose, t2);
      for (let i = 0; i < 3; i++) hip[i] = lastHip[i] * (1 - t2) + hip[i] * t2;
    }
  }
  let next = new Float32Array(bones.length * 4);

  function stand(): void {
    const turned = about(1, yaw + spin);
    for (const [b, { parent, offset, bind }] of bones.entries()) {
      let turn: Turn = [pose[b * 4], pose[b * 4 + 1], pose[b * 4 + 2], pose[b * 4 + 3]];
      if (parent < 0) {
        worldTurns[b] = times(turned, turn);
        const [x, y, z] = rotate(turned, hip);
        worldPlaces[b] = [feet[0] + x, feet[1] + y, feet[2] + z];
      } else {
        const [x, y, z] = rotate(worldTurns[parent], offset as Place);
        const from = worldPlaces[parent];
        worldPlaces[b] = [from[0] + x, from[1] + y, from[2] + z];
        turn = times(worldTurns[parent], turn);
        if (b === NECK || b === HEAD) {
          const own = b === HEAD ? 0.62 : 0.38;
          const side = rotate(turned, [1, 0, 0]);
          const tip = look.y * own;
          const nod: Turn = [
            side[0] * Math.sin(tip / 2),
            side[1] * Math.sin(tip / 2),
            side[2] * Math.sin(tip / 2),
            Math.cos(tip / 2),
          ];
          turn = times(times(about(1, look.x * own), nod), turn);
        }
        worldTurns[b] = turn;
      }
      // the way out of the fitting pose and into this one
      const back: Turn = [-bind[0], -bind[1], -bind[2], bind[3]];
      const [qx, qy, qz, qw] = times(worldTurns[b], back);
      const [px, py, pz] = rotate([qx, qy, qz, qw], [bind[4], bind[5], bind[6]]);
      const [wx, wy, wz] = worldPlaces[b];
      rows.set(
        [
          1 - 2 * (qy * qy + qz * qz),
          2 * (qx * qy - qz * qw),
          2 * (qx * qz + qy * qw),
          wx - px,
          2 * (qx * qy + qz * qw),
          1 - 2 * (qx * qx + qz * qz),
          2 * (qy * qz - qx * qw),
          wy - py,
          2 * (qx * qz - qy * qw),
          2 * (qy * qz + qx * qw),
          1 - 2 * (qx * qx + qy * qy),
          wz - pz,
        ],
        b * 12,
      );
    }
  }

  function settle(): void {
    const { act } = goal;
    const rest = restOf(act);
    if (act === "sit" || act === "float") {
      if (clip === rest) return;
      const { seconds } = clips.get("MeditationSittingEnter") as Clip;
      if (clip !== "MeditationSittingEnter") play("MeditationSittingEnter", { speed: 1.9, isOnce: true });
      else if (time >= seconds) play(rest, { over: 0.35 });
      return;
    }
    play(rest, { over: 0.3 });
  }

  return {
    rows,
    feet,
    /** how full her hands are, and whether the throne stands: 1 once she is posing with them */
    props: { courier: first.act === "courier" ? 1 : 0, throne: first.act === "throne" ? 1 : 0 },
    /** points along a bone, for what she holds in that hand */
    bone: (b: number) => ({
      ahead(reach: number): Place {
        const [x, y, z] = rotate(worldTurns[b], [0, reach, 0]);
        const [px, py, pz] = worldPlaces[b];
        return [px + x, py + y, pz + z];
      },
    }),
    yaw: () => yaw + spin,
    lift: () => lift,

    /** One more trick, if she has the time. */
    poke(): void {
      if (goal.act === "idle" && clip === "Idle") {
        play(TRICKS[tricks % TRICKS.length], { over: 0.1, isOnce: true });
        tricks++;
      } else if (Math.abs(spin) < 0.01) {
        spin = goal.act === "sit" || goal.act === "float" ? -Math.PI * 2 : 0;
        rising = goal.act === "throne" ? 0 : 3.2;
      }
    },

    update(elapsed: number, view: View, gaze: { x: number; y: number }, isStill: boolean): void {
      goal = view;
      const dx = view.spot[0] - feet[0];
      const dz = view.spot[1] - feet[2];
      const gap = Math.hypot(dx, dz);
      const isAway = gap > 0.06;
      const isTricking = once && (clip === "FlipF" || clip === "Jump") && time < (clips.get(clip) as Clip).seconds;
      let heading = view.face + view.turn;
      if (isStill) {
        feet[0] = view.spot[0];
        feet[2] = view.spot[1];
        lift = view.lift;
        yaw = heading;
        spin = 0;
        play(restOf(view.act));
        fade = 1;
      } else if (isAway && lift < 0.9) {
        const speed = Math.min(8.5, 1.6 + gap * 4.2);
        const step = Math.min(gap, speed * elapsed);
        feet[0] += (dx / gap) * step;
        feet[2] += (dz / gap) * step;
        if (gap > 0.35) {
          heading = Math.atan2(dx, dz);
          play("RunF", { over: 0.16, speed: 0.6 + speed * 0.1 });
        } else settle();
      } else if (!isTricking) settle();
      if (!isStill) {
        // she floats up once she sits, and comes down before she runs
        const isUp = view.lift > 0 && !isAway && clip.startsWith("Meditation");
        const target = isUp ? view.lift : 0;
        const pull = isUp ? 7 : 26;
        rising += ((target - lift) * pull - rising * 2 * Math.sqrt(pull)) * elapsed;
        lift += rising * elapsed;
        if (lift < 0) {
          lift = 0;
          rising = 0;
        }
        yaw += turnTo(yaw, heading) * (1 - Math.exp(-elapsed * 11));
        spin += (0 - spin) * (1 - Math.exp(-elapsed * 4));
      }
      time += elapsed * rate;
      fade = Math.min(1, fade + elapsed / fadeFor);
      feet[1] = knoll(feet[0], feet[2]) + lift;
      const ease = isStill ? 1 : 1 - Math.exp(-elapsed * 6);
      const isCurious = clip !== "FlipF" && clip !== "RunF";
      look.x += ((isCurious ? gaze.x * 0.75 - turnTo(0, yaw - view.turn) * 0.55 : 0) - look.x) * ease;
      look.y += ((isCurious ? gaze.y * 0.4 : 0) - look.y) * ease;
      for (const key of ["courier", "throne"] as const) {
        const want = view.act === key && (isStill || gap < 1.2) ? 1 : 0;
        this.props[key] += (want - this.props[key]) * (isStill ? 1 : 1 - Math.exp(-elapsed * 9));
      }
      sample();
      stand();
    },
  };
}
