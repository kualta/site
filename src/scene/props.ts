import type { SceneProgram } from "@flow-industries/ui/webgl";
import type { animateKu } from "./ku";

type Ku = ReturnType<typeof animateKu>;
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

const RIGHT_HAND = 17;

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

/** What she holds and sits on, built here from boxes and turned shapes. */
export function createProps(gl: WebGL2RenderingContext, program: SceneProgram) {
  const models = [throne(), glass(), letter(), parcel()];
  const starts = models.map((_, i) => models.slice(0, i).reduce((sum, rows) => sum + rows.length / 9, 0));
  const array = gl.createVertexArray();
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(models.flat()), gl.STATIC_DRAW);
  for (const slot of [0, 1, 2]) {
    gl.enableVertexAttribArray(slot);
    gl.vertexAttribPointer(slot, 3, gl.FLOAT, false, 36, slot * 12);
  }
  gl.bindVertexArray(null);

  /** Turned by `yaw`, tipped sideways by `tip`, and grown to `size`. */
  const draw = (model: number, [x, y, z]: Triple, yaw: number, size: number, tip = 0) => {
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
    gl.drawArrays(gl.TRIANGLES, starts[model], models[model].length / 9);
  };

  return {
    draw(ku: Ku): void {
      const { courier, throne: seat } = ku.props;
      if (courier < 0.02 && seat < 0.02) return;
      gl.bindVertexArray(array);
      const [x, y, z] = ku.feet;
      const yaw = ku.yaw();
      const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
      const hand = ku.bone(RIGHT_HAND);
      const reach = hand.ahead(0.12);
      if (seat > 0.02) {
        draw(0, [x, y, z], yaw, seat);
        const sip = Math.min(Math.max((reach[1] - y - 1.02) * 4, 0), 1);
        draw(1, [reach[0], reach[1] - 0.1, reach[2]], yaw, seat * 1.25, 0.1 - 0.75 * sip);
      }
      if (courier > 0.02) {
        draw(2, hand.ahead(0.2), yaw, courier, 0.22);
        const [a, b] = [0.3, 0.27];
        draw(3, [x + a * c + b * s, y + 1.14, z - a * s + b * c], yaw, courier, -0.06);
      }
    },
  };
}
