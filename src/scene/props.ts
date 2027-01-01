import type { SceneProgram } from "@flow-industries/ui/webgl";
import type { Ku } from "./ku";
import { isBlack, KEYBOARD, keyAt } from "./piano";
import { SEATS } from "./poses";
import { BONE } from "./rig";
import { knoll, type Spot, SPOTS } from "./views";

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
const LACQUER: Triple = [0.66, 0.63, 0.6];
const FELT: Triple = [0.3, 0.05, 0.07];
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
    /** An outline of [x, z] with a height, its top at `y`, leaned over its left edge by `tilt`. */
    plate(
      outline: readonly (readonly [number, number])[],
      y: number,
      tall: number,
      color: Triple,
      top = color,
      tilt = 0,
    ) {
      const hinge = Math.max(...outline.map(([x]) => x));
      const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
      const place = ([x, z]: readonly [number, number], h: number): Triple => [
        hinge + (x - hinge) * c + h * s,
        y + (hinge - x) * s + h * c,
        z,
      ];
      const lean = ([x, h, z]: Triple): Triple => [x * c + h * s, -x * s + h * c, z];
      const middle = [0, 1].map((k) => outline.reduce((sum, at) => sum + at[k], 0) / outline.length) as [
        number,
        number,
      ];
      for (const [i, from] of outline.entries()) {
        const to = outline[(i + 1) % outline.length];
        const [dx, dz] = [to[0] - from[0], to[1] - from[1]];
        const size = Math.hypot(dx, dz) || 1;
        const out = (dz * (from[0] - middle[0]) - dx * (from[1] - middle[1])) / size > 0 ? 1 : -1;
        const normal = lean([(out * dz) / size, 0, (out * -dx) / size]);
        for (const [at, h] of [
          [from, 0],
          [to, 0],
          [to, -tall],
          [from, 0],
          [to, -tall],
          [from, -tall],
        ] as const)
          corner(place(at, h), normal, color);
        for (const at of [from, to, middle]) corner(place(at, 0), lean([0, 1, 0]), top);
        for (const at of [from, to, middle]) corner(place(at, -tall), lean([0, -1, 0]), top);
      }
    },
    /** A lump over rings of [radius, height] from its foot to its top, uneven all round. */
    lump(
      rings: readonly (readonly [number, number])[],
      [deep, middle]: readonly [number, number],
      color: (normal: Triple, at: Triple) => Triple,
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
        return [Math.cos(turn) * r * uneven, h + rise, Math.sin(turn) * r * uneven * deep + middle];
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

/** The rock she lounges on: a low slab, worn flat on top, with moss where the rain stays. */
function rock() {
  const s = shapes();
  const high = SEATS.rock;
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
    // she sits near its front edge
    [0.6, -0.27],
    (normal, [x, y, z]) => {
      const patch = Math.sin(x * 5.1 + 1) * Math.sin(z * 6.3 + 0.4) + 0.5 * Math.sin(x * 11 + z * 8);
      const isMossy = normal[1] > 0.45 && (x > 0.62 || z < -0.62 || (x < -0.7 && z > -0.3)) && patch > -0.35;
      const shade = 0.72 + 0.5 * Math.min(Math.max(y / high, 0), 1) + 0.1 * patch;
      return (isMossy ? MOSS : STONE).map((value) => value * (isMossy ? 1 : shade)) as unknown as Triple;
    },
  );
  return s.rows;
}

/** From above, low notes on the left: the long straight side, the tail, and the waist back to the high notes. */
const CASE = [
  [0.83, 0.74],
  [0.83, 2.45],
  [0.74, 2.68],
  [0.5, 2.8],
  [0.2, 2.76],
  [-0.06, 2.56],
  [-0.24, 2.24],
  [-0.4, 1.9],
  [-0.62, 1.6],
  [-0.79, 1.3],
  [-0.83, 1.05],
  [-0.83, 0.74],
] as const;

function grand() {
  const s = shapes();
  const { high, ahead, white } = KEYBOARD;
  const inset = CASE.map(([x, z]) => [x * 0.93, 0.8 + (z - 0.74) * 0.955] as const);
  s.plate(CASE, 1.14, 0.34, LACQUER);
  // the rim is solid, so what is inside is drawn a finger over it
  s.plate(inset, 1.146, 0.01, GOLD);
  for (let i = 0; i < 9; i++) s.box([0.66 - i * 0.16, 1.153, 1.22 - i * 0.012], [0.016, 0.008, 0.72 - i * 0.05], IVORY);
  s.box([0, 1.16, 1.0], [1.5, 0.03, 0.09], FELT);
  s.plate(
    CASE.map(([x, z]) => [x, Math.max(z, 1.02)] as const),
    1.2,
    0.03,
    LACQUER,
    IVORY,
    0.72,
  );
  s.box([-0.55, 1.5, 1.28], [0.025, 0.72, 0.025], LACQUER);
  // the bed of keys between its cheeks
  s.box([0, high - 0.1, 0.66], [1.66, 0.12, 0.34], LACQUER);
  for (const side of [-1, 1]) s.box([side * 0.805, high, 0.66], [0.05, 0.1, 0.34], LACQUER);
  s.box([0, high - 0.02, ahead], [52 * white, 0.04, 0.22], IVORY);
  for (let key = 21; key <= 108; key++)
    if (isBlack(key)) s.box([keyAt(key), high + 0.012, ahead + 0.035], [white * 0.58, 0.03, 0.14], EBONY);
    else s.box([keyAt(key) + white / 2, high + 0.0005, ahead], [0.004, 0.003, 0.22], STONE);
  s.box([0, high + 0.1, 0.77], [1.58, 0.2, 0.04], LACQUER);
  // the desk, with the score open on it
  s.box([0, 1.27, 0.93], [0.78, 0.24, 0.025], LACQUER);
  for (const side of [-1, 1]) s.box([side * 0.15, 1.29, 0.91], [0.27, 0.25, 0.01], PAPER);
  for (const [x, z] of [
    [0.68, 0.95],
    [-0.68, 0.95],
    [0.4, 2.45],
  ]) {
    s.turned(
      [x, 0, z],
      [
        [0.03, 0],
        [0.035, 0.1],
        [0.045, 0.14],
        [0.05, 0.5],
        [0.085, 0.72],
        [0.085, 0.82],
      ],
      LACQUER,
    );
    s.turned([x, 0.04, z], ball(0.05), GOLD);
  }
  s.box([0, 0.45, 0.98], [0.05, 0.72, 0.05], LACQUER);
  s.box([0, 0.12, 0.96], [0.3, 0.08, 0.1], LACQUER);
  for (const side of [-1, 0, 1]) s.box([side * 0.09, 0.09, 0.84], [0.05, 0.02, 0.16], GOLD);
  // what she sits on
  s.box([0, SEATS.bench - 0.05, -0.06], [0.84, 0.1, 0.42], FELT);
  s.box([0, SEATS.bench - 0.14, -0.06], [0.82, 0.08, 0.4], LACQUER);
  for (const side of [-1, 1]) for (const z of [-0.22, 0.1]) s.box([side * 0.36, 0.2, z], [0.06, 0.48, 0.06], LACQUER);
  return s.rows;
}

const MODELS = { rock, grand, throne, glass, letter, parcel };

/** What stands on the hill and what she holds, built here from boxes and turned shapes. */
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
  const standAt = (model: keyof typeof MODELS, { at: [x, z], face }: Spot) => draw(model, [x, knoll(x, z), z], face);

  return {
    draw(ku: Ku): void {
      gl.bindVertexArray(array);
      standAt("rock", SPOTS.rock);
      standAt("grand", SPOTS.piano);
      standAt("throne", SPOTS.throne);
      const yaw = ku.heading();
      const [x, y, z] = ku.root();
      const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
      /** from her own space to the valley's */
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
