import type { SceneProgram } from "@flow-industries/ui/webgl";
import type { Ku } from "./ku";
import { isBlack, KEYBOARD, keyAt, PEDAL } from "./piano";
import { SEATS } from "./poses";
import { BONE } from "./rig";
import { knoll, type Spot, SPOTS } from "./views";

type Pair = readonly [number, number];
type Triple = readonly [number, number, number];

const WOOD: Triple = [0.15, 0.062, 0.03];
const VELVET: Triple = [0.36, 0.022, 0.05];
const GOLD: Triple = [0.62, 0.36, 0.1];
const CARD: Triple = [0.5, 0.31, 0.17];
const TAPE: Triple = [0.74, 0.58, 0.4];
const PAPER: Triple = [0.86, 0.82, 0.76];
const STAMP: Triple = [0.66, 0.1, 0.16];
const GLASS: Triple = [0.62, 0.7, 0.78];
const WINE: Triple = [0.24, 0.006, 0.035];
const STONE: Triple = [0.2, 0.2, 0.215];
const MOSS: Triple = [0.085, 0.15, 0.045];
const IVORY: Triple = [0.78, 0.76, 0.72];
const FELT: Triple = [0.3, 0.05, 0.07];
/** Marks a color as lacquered: the shader takes the two off its red again. */
const lacquered = ([r, g, b]: Triple): Triple => [r + 2, g, b];
const WALNUT: Triple = [0.2, 0.07, 0.032];
const HONEY: Triple = [0.5, 0.235, 0.09];
const HARP: Triple = [0.5, 0.25, 0.06];
const STRING: Triple = [0.95, 0.72, 0.36];
const EBONY: Triple = [0.014, 0.014, 0.018];

/** Collects triangles as rows of place, normal and color. */
function shapes() {
  const rows: number[] = [];
  const corner = (place: Triple, normal: Triple, color: Triple) => rows.push(...place, ...normal, ...color);
  return {
    rows,
    /** A box by its middle and its size. */
    box([x, y, z]: Triple, [w, h, d]: Triple, color: Triple): void {
      const half = [w / 2, h / 2, d / 2];
      for (let axis = 0; axis < 3; axis++)
        for (const way of [-1, 1]) {
          const normal = [0, 1, 2].map((i) => (i === axis ? way : 0)) as unknown as Triple;
          const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
          for (const [a, b] of [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, -1],
            [1, 1],
            [-1, 1],
          ]) {
            const at = [x, y, z];
            at[axis] += way * half[axis];
            at[u] += a * half[u];
            at[v] += b * half[v];
            corner(at as unknown as Triple, normal, color);
          }
        }
    },
    /** A turned shape: an outline of [radius, height] spun around its upright, or around the line ahead when `isLying`. */
    turned([x, y, z]: Triple, outline: (readonly [number, number])[], color: Triple, isLying = false): void {
      const sides = 12;
      const lay = (a: number, b: number, c: number): Triple => (isLying ? [a, c, b] : [a, b, c]);
      for (let i = 1; i < outline.length; i++) {
        const [r0, h0] = outline[i - 1];
        const [r1, h1] = outline[i];
        const length = Math.hypot(h1 - h0, r0 - r1) || 1;
        for (let s = 0; s < sides; s++) {
          const point = (turn: number, r: number, h: number) => {
            const [c, n] = [Math.cos(turn), Math.sin(turn)];
            const [a, b, d] = lay(c * r, h, n * r);
            corner(
              [x + a, y + b, z + d],
              lay((c * (h1 - h0)) / length, (r0 - r1) / length, (n * (h1 - h0)) / length),
              color,
            );
          };
          const [t0, t1] = [(s / sides) * Math.PI * 2, ((s + 1) / sides) * Math.PI * 2];
          for (const [t, r, h] of [
            [t0, r0, h0],
            [t1, r0, h0],
            [t1, r1, h1],
            [t0, r0, h0],
            [t1, r1, h1],
            [t0, r1, h1],
          ])
            point(t, r, h);
        }
      }
    },
    /** A box from one place to another that are equally far ahead, such as a stick or a strut. */
    bar(from: Triple, to: Triple, [thick, deep]: readonly [number, number], color: Triple): void {
      const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
      const size = Math.hypot(dx, dy);
      const [ax, ay] = [(-dy / size) * (thick / 2), (dx / size) * (thick / 2)];
      const ends = [
        [from[0] - ax, from[1] - ay],
        [to[0] - ax, to[1] - ay],
        [to[0] + ax, to[1] + ay],
        [from[0] + ax, from[1] + ay],
      ] as const;
      for (const [i, [x0, y0]] of ends.entries()) {
        const [x1, y1] = ends[(i + 1) % 4];
        const long = Math.hypot(x1 - x0, y1 - y0) || 1;
        const normal: Triple = [(y1 - y0) / long, (x0 - x1) / long, 0];
        const [front, rear] = [from[2] - deep / 2, from[2] + deep / 2];
        for (const [x, y, z] of [
          [x0, y0, front],
          [x1, y1, front],
          [x1, y1, rear],
          [x0, y0, front],
          [x1, y1, rear],
          [x0, y0, rear],
        ])
          corner([x, y, z], normal, color);
      }
      for (const way of [-1, 1])
        for (const i of [0, 1, 2, 0, 2, 3])
          corner([ends[i][0], ends[i][1], from[2] + (way * deep) / 2], [0, 0, way], color);
    },
    /**
     * An outline of [x, z] carried up through steps of [how far in, how high, how bright], and filled at both ends. Its
     * bends are round and its corners sharp. `lean` places it, and turns its normals when told they are.
     */
    loft(
      outline: readonly Pair[],
      steps: readonly (readonly [number, number, number?])[],
      color: Triple,
      { foot = color, top = color, lean = (at: Triple): Triple => at } = {},
    ): void {
      const count = outline.length;
      const area = outline.reduce((sum, [x, z], i) => {
        const [x1, z1] = outline[(i + 1) % count];
        return sum + x * z1 - x1 * z;
      }, 0);
      const way = Math.sign(area);
      const edges = outline.map(([x, z], i): Pair => {
        const [x1, z1] = outline[(i + 1) % count];
        const size = Math.hypot(x1 - x, z1 - z);
        return [(way * (z1 - z)) / size, (way * (x - x1)) / size];
      });
      const corners = outline.map((_, i) => {
        const [[a, b], [c, d]] = [edges[(i + count - 1) % count], edges[i]];
        const size = Math.hypot(a + c, b + d);
        const out: Pair = [(a + c) / size, (b + d) / size];
        // further in along a corner than along a side, so the sides stay parallel
        return { out, reach: 1 / Math.max(out[0] * c + out[1] * d, 0.5), isSharp: a * c + b * d < 0.7 };
      });
      const point = (i: number, inward: number, y: number): Triple => {
        const { out, reach } = corners[i % count];
        const [x, z] = outline[i % count];
        return [x - out[0] * inward * reach, y, z - out[1] * inward * reach];
      };
      const place = (at: Triple) => lean(at);
      const facing = (normal: Triple): Triple => {
        const [from, to] = [lean([0, 0, 0]), lean(normal)];
        return [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
      };
      const gloss = color[0] >= 2 ? 2 : 0;
      const lit = (bright = 1): Triple => [(color[0] - gloss) * bright + gloss, color[1] * bright, color[2] * bright];
      for (const [j, [in1, y1, bright1]] of steps.entries()) {
        if (j === 0) continue;
        const [in0, y0, bright0] = steps[j - 1];
        const size = Math.hypot(y1 - y0, in1 - in0);
        const [flat, up] = [(y1 - y0) / size, (in1 - in0) / size];
        for (let i = 0; i < count; i++) {
          const normals = [i, (i + 1) % count].map((k) => {
            const [x, z] = corners[k].isSharp ? edges[i] : corners[k].out;
            return facing([x * flat, up, z * flat]);
          });
          for (const [k, isUpper] of [
            [0, false],
            [1, false],
            [1, true],
            [0, false],
            [1, true],
            [0, true],
          ] as const)
            corner(
              place(point(i + k, isUpper ? in1 : in0, isUpper ? y1 : y0)),
              normals[k],
              lit(isUpper ? bright1 : bright0),
            );
        }
      }
      const middle = [0, 1].map((k) => outline.reduce((sum, at) => sum + at[k], 0) / count);
      for (const [[inward, y], dye, up] of [
        [steps[0], foot, -1],
        [steps[steps.length - 1], top, 1],
      ] as const)
        for (let i = 0; i < count; i++)
          for (const at of [point(i, inward, y), point(i + 1, inward, y), [middle[0], y, middle[1]] as const])
            corner(place(at), facing([0, up, 0]), dye);
    },
    /** A lump over rings of [radius, height] from its foot to its top, uneven all round. */
    lump(
      rings: readonly (readonly [number, number])[],
      [deep, middle]: readonly [number, number],
      color: (normal: Triple, at: Triple) => Triple,
      aside = 0,
    ): void {
      const sides = 22;
      const point = (ring: number, side: number): Triple => {
        const turn = (side / sides) * Math.PI * 2;
        const [r, h] = rings[Math.min(Math.max(ring, 0), rings.length - 1)];
        const uneven =
          1 +
          0.09 * Math.sin(turn * 2 + 0.7) +
          0.06 * Math.sin(turn * 3 + 2 + h * 3) +
          0.035 * Math.sin(turn * 7 + h * 9);
        const rise = 0.03 * Math.sin(turn * 3 + 1) * Math.min(r * 1.4, 1);
        return [Math.cos(turn) * r * uneven + aside, h + rise, Math.sin(turn) * r * uneven * deep + middle];
      };
      const normalAt = (ring: number, side: number): Triple => {
        const [a, b] = [point(ring, side - 1), point(ring, side + 1)];
        const [c, d] = [point(ring - 1, side), point(ring + 1, side)];
        const [u, v] = [b.map((n, i) => n - a[i]), d.map((n, i) => n - c[i])];
        const n = [v[1] * u[2] - v[2] * u[1], v[2] * u[0] - v[0] * u[2], v[0] * u[1] - v[1] * u[0]];
        const size = Math.hypot(...n);
        return size < 1e-5 ? [0, 1, 0] : (n.map((value) => value / size) as unknown as Triple);
      };
      for (let ring = 0; ring < rings.length - 1; ring++)
        for (let side = 0; side < sides; side++)
          for (const [i, j] of [
            [0, 0],
            [0, 1],
            [1, 1],
            [0, 0],
            [1, 1],
            [1, 0],
          ]) {
            const [at, normal] = [point(ring + i, side + j), normalAt(ring + i, side + j)];
            corner(at, normal, color(normal, at));
          }
    },
  };
}

const ball = (r: number): (readonly [number, number])[] =>
  Array.from({ length: 7 }, (_, i) => [Math.sin((i / 6) * Math.PI) * r, -Math.cos((i / 6) * Math.PI) * r] as const);

function throne() {
  const s = shapes();
  s.box([0, 0.24, 0.06], [0.98, 0.2, 0.86], WOOD);
  s.box([0, 0.42, 0.08], [0.78, 0.18, 0.8], VELVET);
  s.box([0, 1.02, -0.4], [0.9, 1.5, 0.12], WOOD);
  s.box([0, 1.02, -0.33], [0.68, 1.16, 0.1], VELVET);
  for (const side of [-1, 1]) {
    s.box([side * 0.48, 0.98, -0.4], [0.14, 1.76, 0.18], WOOD);
    s.turned([side * 0.48, 1.94, -0.4], ball(0.11), GOLD);
    s.box([side * 0.49, 0.62, 0.06], [0.16, 0.34, 0.8], VELVET);
    s.turned(
      [side * 0.49, 0.8, 0.06],
      [
        [0, 0.44],
        [0.12, 0.44],
        [0.12, -0.38],
        [0, -0.38],
      ],
      VELVET,
      true,
    );
    s.turned(
      [side * 0.49, 0.8, 0.5],
      [
        [0, 0.03],
        [0.085, 0.03],
        [0.085, -0.03],
        [0, -0.03],
      ],
      GOLD,
      true,
    );
    for (const z of [0.42, -0.36]) s.box([side * 0.42, 0.07, z], [0.13, 0.16, 0.13], WOOD);
    for (const [button, high] of [
      [0.17, 0.85],
      [0.17, 1.3],
    ])
      s.turned([side * button, high, -0.275], ball(0.028), GOLD);
  }
  s.box([0, 1.82, -0.4], [0.72, 0.12, 0.14], WOOD);
  s.turned([0, 1.95, -0.4], ball(0.14), GOLD);
  for (const side of [-1, 1]) s.turned([side * 0.2, 1.9, -0.4], ball(0.09), GOLD);
  return s.rows;
}

function glass() {
  const s = shapes();
  s.turned(
    [0, 0, 0],
    [
      [0, 0],
      [0.055, 0.004],
      [0.05, 0.012],
      [0.01, 0.02],
      [0.01, 0.13],
      [0.035, 0.145],
    ],
    GLASS,
  );
  s.turned(
    [0, 0, 0],
    [
      [0.035, 0.145],
      [0.072, 0.18],
      [0.082, 0.215],
      [0, 0.216],
    ],
    WINE,
  );
  s.turned(
    [0, 0, 0],
    [
      [0.082, 0.215],
      [0.078, 0.26],
      [0.064, 0.3],
    ],
    GLASS,
  );
  return s.rows;
}

function letter() {
  const s = shapes();
  s.box([0, 0, 0], [0.36, 0.24, 0.02], CARD);
  s.box([0, 0, 0.011], [0.33, 0.21, 0.006], PAPER);
  s.box([0.11, 0.06, 0.016], [0.07, 0.06, 0.006], STAMP);
  s.box([-0.05, -0.03, 0.016], [0.14, 0.02, 0.006], CARD);
  return s.rows;
}

function parcel() {
  const s = shapes();
  s.box([0, 0, 0], [0.44, 0.32, 0.34], CARD);
  s.box([0, 0, 0], [0.09, 0.326, 0.346], TAPE);
  s.box([0.13, 0.04, 0.172], [0.12, 0.09, 0.006], PAPER);
  s.box([0.155, 0.06, 0.176], [0.04, 0.035, 0.006], STAMP);
  return s.rows;
}

/** Where its right foot rests. */
const STEP = { at: [-0.34, 0.58], high: 0.475 } as const;

/** The rock Ku lounges on: a low slab, worn flat on top, with moss where the rain stays, and a smaller one for a foot. */
function rock() {
  const s = shapes();
  // Ku sits that high, and what it wears is a little lower
  const high = SEATS.rock - 0.05;
  s.lump(
    [
      [1.2, -0.3],
      [1.24, -0.05],
      [1.2, 0.16],
      [1.1, 0.34],
      [0.97, 0.49],
      [0.8, high - 0.045],
      [0.55, high - 0.005],
      [0.25, high],
      [0, high],
    ],
    // Ku sits near its front edge
    [0.6, -0.27],
    (normal, [x, y, z]) => {
      const patch = Math.sin(x * 5.1 + 1) * Math.sin(z * 6.3 + 0.4) + 0.5 * Math.sin(x * 11 + z * 8);
      const isMossy = normal[1] > 0.45 && (x > 0.62 || z < -0.62 || (x < -0.7 && z > -0.3)) && patch > -0.35;
      const shade = 0.72 + 0.5 * Math.min(Math.max(y / high, 0), 1) + 0.1 * patch;
      return (isMossy ? MOSS : STONE).map((value) => value * (isMossy ? 1 : shade)) as unknown as Triple;
    },
  );
  s.lump(
    [
      [0.4, -0.3],
      [0.42, -0.05],
      [0.39, 0.2],
      [0.34, 0.35],
      [0.26, STEP.high - 0.025],
      [0.14, STEP.high],
      [0, STEP.high],
    ],
    [0.85, STEP.at[1]],
    (_, [, y]) => STONE.map((value) => value * (0.7 + 0.42 * Math.max(y / STEP.high, 0))) as unknown as Triple,
    STEP.at[0],
  );
  return s.rows;
}

/** From above, low notes on the left: the long straight side, the tail, and the waist back to the high notes. */
const CASE: readonly Pair[] = [
  [0.83, 0.74],
  [0.83, 1.5],
  ...bend([
    [0.83, 2.3],
    [0.79, 2.6],
    [0.58, 2.8],
    [0.28, 2.8],
    [0.02, 2.62],
    [-0.17, 2.3],
    [-0.34, 1.94],
    [-0.58, 1.64],
    [-0.78, 1.38],
    [-0.83, 1.1],
  ]),
  [-0.83, 0.74],
];

/** A smooth line through points, which keeps its two ends. */
function bend(points: readonly Pair[]): Pair[] {
  const at = (i: number) => points[Math.min(Math.max(i, 0), points.length - 1)];
  const line = points.slice(1).flatMap((_, i) =>
    [0, 1, 2, 3].map((step): Pair => {
      const t = step / 4;
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      const through = (k: 0 | 1) =>
        0.5 *
        (2 * b[k] +
          (c[k] - a[k]) * t +
          (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t +
          (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t);
      return [through(0), through(1)];
    }),
  );
  return [...line, points[points.length - 1]];
}

/** A box seen from above, its corners round. */
const pad = (x: number, z: number, [w, d]: Pair, round: number): Pair[] =>
  [0, 1, 2, 3].flatMap((quarter) =>
    [0, 1, 2, 3].map((step): Pair => {
      const turn = ((quarter + step / 3) * Math.PI) / 2;
      const [right, far] = [quarter === 0 || quarter === 3 ? 1 : -1, quarter < 2 ? 1 : -1];
      return [x + right * (w / 2 - round) + Math.cos(turn) * round, z + far * (d / 2 - round) + Math.sin(turn) * round];
    }),
  );

function grand() {
  const s = shapes();
  const { high, ahead, white } = KEYBOARD;
  const wood = lacquered(WALNUT);
  // a hollow rim, and the harp down inside it
  s.loft(
    CASE,
    [
      [0.05, 0.79, 0.5],
      [0.004, 0.82, 0.62],
      [0, 1.115],
      [0.014, 1.14, 1.5],
      [0.05, 1.14, 1.5],
      [0.055, 1.07, 0.7],
    ],
    wood,
    { top: HARP },
  );
  s.loft(
    CASE,
    [
      [-0.004, 0.858],
      [-0.004, 0.872],
    ],
    GOLD,
  );
  for (let i = 0; i < 10; i++) {
    const t = i / 9;
    const from: Pair = [0.7 - t * 1.36, 1.14];
    // the strings fan out towards the tail, and the high ones are short
    const far = 2.62 - 1.35 * t ** 0.8;
    s.bar(
      [from[0], 1.083, (from[1] + far) / 2],
      [from[0] + 0.011, 1.083, (from[1] + far) / 2],
      [0.007, far - from[1]],
      STRING,
    );
  }
  for (const [x, z, r] of [
    [0.56, 2.56, 0.075],
    [0.3, 2.6, 0.06],
    [0.12, 2.42, 0.045],
  ])
    s.turned(
      [x, 1.074, z],
      [
        [r, 0],
        [r, 0.008],
        [r * 0.7, 0.008],
        [0, 0.001],
      ],
      wood,
    );
  s.box([0, 1.1, 1.06], [1.5, 0.05, 0.08], FELT);

  // the lid, folded back at the front and held open
  const tilt = 0.74;
  const [c, n] = [Math.cos(tilt), Math.sin(tilt)];
  const lid = CASE.map(([x, z]): Pair => [x * 1.02, Math.max(z, 1.06) * 1.006]);
  s.loft(
    lid,
    [
      [0.012, 0, 0.8],
      [0, 0.008, 1.3],
      [0, 0.026, 1.3],
      [0.012, 0.034],
    ],
    wood,
    {
      foot: lacquered(HONEY),
      top: wood,
      lean: ([x, y, z]) => [0.84 + (x - 0.84) * c + y * n, 1.15 - (x - 0.84) * n + y * c, z],
    },
  );
  const held = 1.15 + 1.3 * n;
  s.bar([-0.62, 1.1, 1.5], [0.84 - 1.3 * c, held, 1.5], [0.024, 0.024], GOLD);

  // the bed of keys between its cheeks
  s.loft(
    pad(0, 0.64, [1.68, 0.36], 0.03),
    [
      [0.03, high - 0.17, 0.5],
      [0, high - 0.14, 0.7],
      [0, high - 0.045],
      [0.01, high - 0.035, 1.5],
    ],
    wood,
  );
  for (const side of [-1, 1])
    s.loft(
      pad(side * 0.81, 0.66, [0.06, 0.34], 0.028),
      [
        [0, high - 0.04],
        [0, high + 0.035],
        [0.012, high + 0.05, 1.5],
      ],
      wood,
    );
  s.box([0, high - 0.02, ahead], [52 * white, 0.04, 0.22], IVORY);
  for (let key = 21; key <= 108; key++)
    if (isBlack(key)) s.box([keyAt(key), high + 0.012, ahead + 0.035], [white * 0.58, 0.03, 0.14], EBONY);
    else s.box([keyAt(key) + white / 2, high + 0.0005, ahead], [0.004, 0.003, 0.22], STONE);
  s.box([0, high + 0.006, 0.746], [1.56, 0.02, 0.014], FELT);
  s.box([0, high + 0.09, 0.765], [1.56, 0.18, 0.03], wood);
  s.box([0, high + 0.1, 0.749], [0.2, 0.022, 0.004], GOLD);

  // the desk with its round shoulders, and the score open on it
  const shoulders = (wide: number, tall: number, z: number, deep: number, color: Triple) => {
    for (let i = 0; i < 28; i++) {
      const [x0, x1] = [i, i + 1].map((k) => (k / 28 - 0.5) * wide);
      const y = tall * (0.72 + 0.28 * Math.cos(((x0 + x1) / wide) * (Math.PI / 2)) ** 0.7);
      s.box([(x0 + x1) / 2, 1.14 + y / 2, z], [wide / 28 + 0.001, y, deep], color);
    }
  };
  shoulders(0.92, 0.3, 0.95, 0.024, wood);
  s.box([0, 1.155, 0.915], [0.8, 0.02, 0.07], wood);
  for (const side of [-1, 1]) {
    s.box([side * 0.135, 1.285, 0.929], [0.25, 0.24, 0.008], PAPER);
    for (let line = 0; line < 4; line++) s.box([side * 0.135, 1.36 - line * 0.05, 0.924], [0.19, 0.01, 0.004], STONE);
  }

  const leg = (at: Triple, tall: number, wide: number) => {
    const around = (outline: readonly Pair[]) => outline.map(([r, y]): Pair => [r * wide, y * tall]);
    s.turned(
      at,
      around([
        [0.3, 0.05],
        [0.42, 0.12],
        [0.34, 0.17],
        [0.5, 0.36],
        [0.66, 0.6],
        [0.5, 0.68],
        [0.82, 0.73],
        [0.82, 0.78],
        [0.56, 0.82],
        [1, 0.92],
        [1, 1],
      ]),
      wood,
    );
    s.turned(
      at,
      around([
        [0.52, 0.68],
        [0.86, 0.735],
        [0.86, 0.775],
        [0.58, 0.815],
      ]),
      GOLD,
    );
    s.turned([at[0], tall * 0.05, at[2]], ball(wide * 0.5), GOLD);
  };
  for (const [x, z] of [
    [0.69, 0.92],
    [-0.69, 0.92],
    [0.42, 2.46],
  ])
    leg([x, 0, z], 0.81, 0.095);

  // the pedals hang from a lyre
  for (const side of [-1, 1])
    for (let i = 0; i < 6; i++) {
      const [from, to] = [i, i + 1].map((k): Triple => {
        const t = k / 6;
        return [side * (0.05 + 0.085 * Math.sin(Math.PI * t ** 1.3)), 0.14 + 0.67 * t, 0.98];
      });
      s.bar(from, to, [0.026, 0.035], wood);
    }
  s.box([0, 0.47, 0.98], [0.012, 0.64, 0.012], GOLD);
  s.loft(
    pad(0, 0.96, [0.34, 0.13], 0.05),
    [
      [0, 0.08, 0.6],
      [0, 0.14],
      [0.015, 0.155, 1.5],
    ],
    wood,
  );
  // the outer two move, and are drawn on their own
  s.rows.push(...pedal(0));

  // what Ku sits on
  const seat = pad(0, -0.06, [0.86, 0.44], 0.06);
  s.loft(
    seat,
    [
      [0.03, SEATS.bench - 0.17, 0.5],
      [0.012, SEATS.bench - 0.16, 0.7],
      [0.012, SEATS.bench - 0.09],
    ],
    wood,
  );
  s.loft(
    seat,
    [
      [0.02, SEATS.bench - 0.09, 0.7],
      [-0.006, SEATS.bench - 0.065],
      [-0.006, SEATS.bench - 0.035, 1.1],
      [0.02, SEATS.bench - 0.01, 1.3],
      [0.08, SEATS.bench, 1.4],
    ],
    FELT,
    { top: [0.4, 0.068, 0.095] },
  );
  for (const side of [-1, 1]) for (const z of [-0.22, 0.1]) leg([side * 0.36, 0, z], SEATS.bench - 0.15, 0.05);
  return s.rows;
}

/** One of the three pedals, `x` from the middle. */
function pedal(x: number): number[] {
  const s = shapes();
  s.box([x, 0.1, 0.85], [0.045, 0.016, 0.15], GOLD);
  return s.rows;
}
const soft = () => pedal(PEDAL.aside);
const sustain = () => pedal(-PEDAL.aside);

const MODELS = { soft, sustain, rock, grand, throne, glass, letter, parcel };

/** What stands on the hill and what Ku holds, built here from boxes and turned shapes. */
export function createProps(gl: WebGL2RenderingContext, program: SceneProgram) {
  const corners: number[] = [];
  const ranges = Object.fromEntries(
    Object.entries(MODELS).map(([name, make]) => {
      const start = corners.length / 9;
      for (const value of make()) corners.push(value);
      return [name, [start, corners.length / 9 - start]];
    }),
  ) as Record<keyof typeof MODELS, [number, number]>;
  const array = gl.createVertexArray();
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW);
  for (const slot of [0, 1, 2]) {
    gl.enableVertexAttribArray(slot);
    gl.vertexAttribPointer(slot, 3, gl.FLOAT, false, 36, slot * 12);
  }
  gl.bindVertexArray(null);

  /** Turned by `yaw`, tipped sideways by `tip`, and grown to `size`. */
  const draw = (model: keyof typeof MODELS, [x, y, z]: Triple, yaw: number, size = 1, tip = 0) => {
    const [c, s] = [Math.cos(yaw) * size, Math.sin(yaw) * size];
    const [d, e] = [Math.cos(tip), Math.sin(tip)];
    gl.uniformMatrix4fv(program.at("stand"), false, [
      c * d,
      e * size,
      -s * d,
      0,
      -c * e,
      d * size,
      s * e,
      0,
      s,
      0,
      c,
      0,
      x,
      y,
      z,
      1,
    ]);
    gl.drawArrays(gl.TRIANGLES, ...ranges[model]);
  };
  const standAt = (model: keyof typeof MODELS, { at: [x, z], face }: Spot, up = 0) =>
    draw(model, [x, knoll(x, z) + up, z], face);

  return {
    draw(ku: Ku): void {
      gl.bindVertexArray(array);
      standAt("rock", SPOTS.rock);
      standAt("grand", SPOTS.piano);
      for (const [i, name] of (["soft", "sustain"] as const).entries())
        standAt(name, SPOTS.piano, -PEDAL.drop * ku.pedals()[i]);
      standAt("throne", SPOTS.throne);
      const yaw = ku.heading();
      const [x, y, z] = ku.root();
      const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
      /** from its own space to the valley's */
      const beside = ([a, b, d]: Triple): Triple => [x + a * c + d * s, y + b, z - a * s + d * c];
      const act = ku.act();
      if (act === "throne") {
        const held = ku.along(BONE.RightHand, 0.12);
        const sip = Math.min(Math.max((held[1] - y - 1.02) * 4, 0), 1);
        draw("glass", [held[0], held[1] - 0.1, held[2]], yaw, 1.25, 0.1 - 0.75 * sip);
      }
      if (act === "courier") {
        draw("letter", ku.along(BONE.RightHand, 0.2), yaw, 1, 0.22);
        draw("parcel", beside([0.3, 1.14, 0.27]), yaw, 1, -0.06);
      }
    },
  };
}
