import {
  areCompiled,
  type CreateScene,
  createCloudNoise,
  createFinish,
  createProgram,
  createTarget,
  createTexture,
  drawScreen,
  SCREEN_VERTEX,
  type SceneProgram,
} from "@flow-industries/ui/webgl";
import { animateKu, type Hearing, type Ku } from "./ku";
import { createProps } from "./props";
import { BONE, loadKu, type Place } from "./rig";
import * as shaders from "./shaders";
import { type View, viewOf } from "./views";

const PUFFS = 0;
const DRAWN = 1;
const MIRROR = 2;
const PICTURE = 3;
const ACROSS = 190;
const OUTWARD = 230;
const TREES = 2600;
const FLOWERS = 1400;
const MOTES = 260;
/** How thick the line around Ku is, for each metre it is away. */
const OUTLINE = 0.0011;
/** Half the camera's view, up and down. */
const TALL = Math.tan((35 * Math.PI) / 360);
/** How fast the camera travels. It is there in about a second, a little after the page. */
const TRAVEL = 5.2;
/** How long, in seconds, a hushed scene goes on before it rests. */
const SETTLING = 3;

type Color = readonly [number, number, number];
interface Hour {
  light: Color;
  beam: Color;
  high: Color;
  low: Color;
  shade: Color;
}
const DAY: Hour = {
  light: [-0.66, 0.36, -0.62],
  beam: [3.0, 2.4, 1.72],
  high: [0.035, 0.155, 0.53],
  low: [0.5, 0.58, 0.7],
  shade: [0.3, 0.42, 0.62],
};
const NIGHT: Hour = {
  light: [0.3, 0.235, -0.925],
  beam: [0.42, 0.54, 0.92],
  high: [0.0035, 0.0085, 0.03],
  low: [0.034, 0.066, 0.15],
  shade: [0.032, 0.05, 0.105],
};

/** What the page tells the scene, and the scene tells the page. */
export interface Stage {
  path: string;
  /** a sheet of music covers the page, and the camera is up where nothing is behind it */
  isSheet: boolean;
  /** nearly all of it is covered, so it can rest once everything has arrived */
  isHushed: boolean;
  isWinter: boolean;
  /** bumped for each click on it, and where the last one came from: its left on screen at -1, its right at 1 */
  pokes: number;
  pokedFrom: number;
  /** the way the page was last pulled: 1 is down, and it wears off */
  pull: number;
  /** the record that is on, if it is one Ku can play */
  hear?: () => Hearing | undefined;
  /** its outline on the page, from 0 to 1, once Ku is there */
  outline?: { left: number; right: number; top: number; bottom: number; head: number };
}

/** The valley around the site, with Ku in it. */
export const createValley =
  (stage: Stage): CreateScene =>
  (canvas, firstLook) => {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) return null;
    const puffs = createCloudNoise(gl, PUFFS);
    const finish = createFinish(gl, PICTURE);
    const make = (vertex: string, fragment: string) => createProgram(gl, vertex, fragment);
    const land = make(shaders.LAND_VERTEX, shaders.LAND_FRAGMENT);
    const water = make(shaders.WATER_VERTEX, shaders.WATER_FRAGMENT);
    const trees = make(shaders.TREE_VERTEX, shaders.TREE_FRAGMENT);
    const grass = make(shaders.GRASS_VERTEX, shaders.GRASS_FRAGMENT);
    const flowers = make(shaders.FLOWER_VERTEX, shaders.FLOWER_FRAGMENT);
    const motes = make(shaders.MOTE_VERTEX, shaders.MOTE_FRAGMENT);
    const figure = make(shaders.KU_VERTEX, shaders.KU_FRAGMENT);
    const things = make(shaders.PROP_VERTEX, shaders.PROP_FRAGMENT);
    const sky = make(SCREEN_VERTEX, shaders.SKY_FRAGMENT);
    const copy = make(SCREEN_VERTEX, shaders.COPY_FRAGMENT);
    const all = [
      puffs.program,
      land,
      water,
      trees,
      grass,
      flowers,
      motes,
      figure,
      things,
      sky,
      copy,
      finish.programOf(firstLook),
    ];
    if (!land || !water || !trees || !grass || !flowers || !motes || !figure || !things || !sky || !copy) return null;

    const numbers = new Float32Array(48);
    const world = gl.createBuffer();
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, world);
    gl.bufferData(gl.UNIFORM_BUFFER, numbers.byteLength, gl.DYNAMIC_DRAW);

    const nothing = gl.createVertexArray();
    const ground = gl.createVertexArray();
    gl.bindVertexArray(ground);
    const spots = new Float32Array((ACROSS + 1) * (OUTWARD + 1) * 2);
    const faces = new Uint32Array(ACROSS * OUTWARD * 6);
    for (let j = 0, v = 0; j <= OUTWARD; j++)
      for (let i = 0; i <= ACROSS; i++, v += 2) {
        spots[v] = i / ACROSS;
        spots[v + 1] = j / OUTWARD;
      }
    for (let j = 0, f = 0; j < OUTWARD; j++)
      for (let i = 0; i < ACROSS; i++, f += 6) {
        const a = j * (ACROSS + 1) + i;
        const b = a + ACROSS + 1;
        faces.set([a, a + 1, b, b, a + 1, b + 1], f);
      }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, spots, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, faces, gl.STATIC_DRAW);

    const props = createProps(gl, things);
    const skinned = gl.createVertexArray();
    let ku: Ku | undefined;
    let isKuless = false;
    let corners = 0;
    let arrived = 0;
    let wide = TALL;
    const wanted = () => viewOf(stage.path, wide, stage.isSheet);
    loadKu()
      .then((body) => {
        if (gl.isContextLost()) return;
        gl.bindVertexArray(skinned);
        const attribute = (
          slot: number,
          data: ArrayBufferView,
          size: number,
          type: number,
          kind: "whole" | "even" | "raw",
        ) => {
          gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
          gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
          gl.enableVertexAttribArray(slot);
          if (kind === "whole") gl.vertexAttribIPointer(slot, size, type, 0, 0);
          else gl.vertexAttribPointer(slot, size, type, kind === "even", 0, 0);
        };
        attribute(0, body.place, 3, gl.SHORT, "even");
        attribute(1, body.normal, 3, gl.BYTE, "even");
        attribute(2, body.ink, 1, gl.UNSIGNED_BYTE, "raw");
        attribute(3, body.held, 4, gl.UNSIGNED_BYTE, "whole");
        attribute(4, body.weights, 4, gl.UNSIGNED_BYTE, "even");
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, body.indices, gl.STATIC_DRAW);
        gl.bindVertexArray(null);
        corners = body.indices.length;
        ku = animateKu(body, wanted());
        canvas.dispatchEvent(new Event("ku"));
      })
      .catch((error) => {
        isKuless = true;
        console.warn("The valley is without Ku:", error);
      });

    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const colors = gl.createRenderbuffer();
    const depths = gl.createRenderbuffer();
    const scene = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene);
    const attach = () => {
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colors);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depths);
    };
    const drawn = createTexture(gl, DRAWN, gl.LINEAR, gl.CLAMP_TO_EDGE);
    const resolved = createTarget(gl, drawn);
    const shine = createTexture(gl, MIRROR, gl.LINEAR, gl.CLAMP_TO_EDGE);
    const mirror = createTarget(gl, shine);
    const mirrorDepths = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, mirrorDepths);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, mirrorDepths);

    let width = 2;
    let height = 2;
    let isBaked = false;
    let wokenAt: number | undefined;
    let pokes = stage.pokes;
    /** the camera now, and how fast each part of it is moving */
    let camera: number[] | undefined;
    let speeds = [0, 0, 0, 0, 0, 0];
    const partsOf = ({ eye, turn, level, lean }: View) => [...eye, turn, level, lean];

    const use = (made: SceneProgram) => {
      made.activate();
      const block = gl.getUniformBlockIndex(made.program, "World");
      if (block !== gl.INVALID_INDEX) gl.uniformBlockBinding(made.program, block, 0);
      gl.uniform1i(made.at("puffs"), PUFFS);
    };

    const drawLand = () => {
      use(land);
      gl.bindVertexArray(ground);
      gl.drawElements(gl.TRIANGLES, faces.length, gl.UNSIGNED_INT, 0);
      use(trees);
      gl.bindVertexArray(nothing);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 54, TREES);
    };

    return {
      isReady: () => areCompiled(gl, all) && (ku !== undefined || isKuless),
      resize(nextWidth, nextHeight) {
        wokenAt = undefined;
        canvas.width = nextWidth;
        canvas.height = nextHeight;
        wide = (TALL * nextWidth) / nextHeight;
        // a look with big pixels draws few of them, so each can be made of several
        const fine = nextWidth < canvas.clientWidth * 0.6 ? 2 : 1;
        width = nextWidth * fine;
        height = nextHeight * fine;
        finish.resize(nextWidth, nextHeight);
        gl.bindRenderbuffer(gl.RENDERBUFFER, colors);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, width, height);
        gl.bindRenderbuffer(gl.RENDERBUFFER, depths);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, scene);
        attach();
        gl.bindRenderbuffer(gl.RENDERBUFFER, mirrorDepths);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width / 2, height / 2);
        for (const [unit, texture, w, h] of [
          [DRAWN, drawn, width, height],
          [MIRROR, shine, width / 2, height / 2],
        ] as const) {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        }
      },
      draw(moment) {
        const isMoving = !stage.isHushed || moment.isStill || Math.abs(moment.night - Math.round(moment.night)) > 0.003;
        if (isMoving || wokenAt === undefined) wokenAt = moment.seconds;
        else if (moment.seconds - wokenAt > SETTLING) return;
        if (!isBaked) puffs.bake();
        isBaked = true;
        const { night, seconds, isStill, gaze, approach } = moment;
        const elapsed = arrived ? Math.min(Math.max(seconds - arrived, 0), 0.1) : 0;
        arrived = seconds;

        const view = wanted();
        const goal = partsOf(view);
        if (!camera || isStill) {
          camera = goal;
          speeds = speeds.map(() => 0);
        } else {
          const fades = Math.exp(-TRAVEL * elapsed);
          for (const [i, to] of goal.entries()) {
            const gap = camera[i] - to;
            const pull = speeds[i] + TRAVEL * gap;
            camera[i] = to + (gap + pull * elapsed) * fades;
            speeds[i] = (speeds[i] - TRAVEL * pull * elapsed) * fades;
          }
        }
        const [x, y, z, turn, level, lean] = camera;
        const eye = [x + moment.x * 0.45 * lean, y - moment.y * 0.16 * lean + approach * 2.4, z + approach * 9];
        const yaw = turn - moment.x * 0.022 * lean;
        const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
        const [near, far] = [0.3, 4200];
        // world to screen: turned, moved, and with the horizon slid to `level`
        const row = (a: number, b: number, c: number) => [a, b, c, -(a * eye[0] + b * eye[1] + c * eye[2])];
        const side = row(cos, 0, sin).map((v) => v / wide);
        const ahead = row(sin, 0, -cos);
        const up = row(0, 1, 0).map((v, i) => v / TALL + level * ahead[i]);
        const depth = ahead.map((v) => (v * (far + near)) / (far - near));
        depth[3] -= (2 * far * near) / (far - near);
        /** Where something is on screen, from -1 to 1, and how far ahead. */
        const project = (p: Place) => {
          const along = (line: number[]) => line[0] * p[0] + line[1] * p[1] + line[2] * p[2] + line[3];
          const w = along(ahead);
          return [along(side) / w, along(up) / w, w];
        };
        if (pokes !== stage.pokes) ku?.poke(stage.pokedFrom);
        pokes = stage.pokes;
        ku?.update({
          view,
          elapsed,
          isStill,
          gaze: { x: gaze.x, y: gaze.y + (isStill ? 0 : stage.pull * 1.4) },
          hearing: stage.hear?.(),
          isSeen(place) {
            const [across, high, far] = project(place);
            return far > 0 && Math.abs(across) < 1 + 1.3 / (far * wide) && Math.abs(high) < 1 + 1.3 / (far * TALL);
          },
        });
        stage.pull *= Math.exp(-elapsed * 1.6);

        const mix = (key: keyof Hour) => DAY[key].map((v, i) => v + (NIGHT[key][i] - v) * night);
        const aim = mix("light");
        const size = Math.hypot(...aim);
        for (let c = 0; c < 4; c++) numbers.set([side[c], up[c], depth[c], ahead[c]], c * 4);
        const [x0, y0, z0] = ku?.root() ?? [0, -99, 0];
        const shadow = [x0, y0 + (ku?.lift() ?? 0), z0, ku?.act() === "courier" ? 1 : 0];
        const winter = stage.isWinter ? 1 : 0;
        const fill = (isMirror: boolean) => {
          numbers.set([...eye, level, sin, cos, wide, TALL, ...aim.map((v) => v / size), night], 16);
          numbers.set(
            [...mix("beam"), seconds, ...mix("high"), winter, ...mix("low"), isMirror ? 1 : 0, ...mix("shade"), 0],
            28,
          );
          // only its feet press the grass down: elsewhere Ku is off the ground
          numbers.set(shadow, 44);
          gl.bindBuffer(gl.UNIFORM_BUFFER, world);
          gl.bufferSubData(gl.UNIFORM_BUFFER, 0, numbers);
        };

        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.disable(gl.BLEND);
        gl.activeTexture(gl.TEXTURE0 + MIRROR);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, mirror);
        gl.viewport(0, 0, width / 2, height / 2);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        fill(true);
        drawLand();

        gl.bindFramebuffer(gl.FRAMEBUFFER, scene);
        gl.viewport(0, 0, width, height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        fill(false);
        gl.activeTexture(gl.TEXTURE0 + MIRROR);
        gl.bindTexture(gl.TEXTURE_2D, shine);
        if (ku) {
          use(figure);
          gl.uniform4fv(figure.at("pose"), ku.rows);
          gl.bindVertexArray(skinned);
          gl.uniform1f(figure.at("line"), 0);
          gl.drawElements(gl.TRIANGLES, corners, gl.UNSIGNED_SHORT, 0);
          gl.uniform1f(figure.at("line"), OUTLINE);
          gl.enable(gl.CULL_FACE);
          // behind what it is around, or it would show through between two fingers
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(2, 500);
          gl.cullFace(gl.FRONT);
          gl.drawElements(gl.TRIANGLES, corners, gl.UNSIGNED_SHORT, 0);
          gl.disable(gl.CULL_FACE);
          gl.disable(gl.POLYGON_OFFSET_FILL);
          use(things);
          props.draw(ku);
        }
        gl.bindVertexArray(nothing);
        use(grass);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 5, wide < TALL ? 30000 : 58000);
        use(flowers);
        const dot = height / (2 * TALL);
        gl.uniform1f(flowers.at("dotSize"), dot);
        gl.drawArrays(gl.POINTS, 0, FLOWERS);
        drawLand();
        use(water);
        gl.uniform1i(water.at("mirror"), MIRROR);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        use(sky);
        drawScreen(gl);
        use(motes);
        gl.uniform1f(motes.at("dotSize"), dot);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.drawArrays(gl.POINTS, 0, MOTES);
        gl.depthMask(true);
        gl.disable(gl.BLEND);

        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, scene);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolved);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.disable(gl.DEPTH_TEST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, finish.target(moment.look));
        gl.viewport(0, 0, canvas.width, canvas.height);
        use(copy);
        gl.activeTexture(gl.TEXTURE0 + DRAWN);
        gl.bindTexture(gl.TEXTURE_2D, drawn);
        gl.uniform1i(copy.at("drawn"), DRAWN);
        drawScreen(gl);
        finish.draw(moment);

        if (!ku) return;
        const seen = ku.places().map(project);
        const [acrosses, highs] = [seen.map(([across]) => across), seen.map(([, high]) => high)];
        const [, , away] = seen[0];
        const [padX, padY] = [0.16 / (away * wide), 0.16 / (away * TALL)];
        stage.outline = {
          left: (Math.min(...acrosses) - padX) / 2 + 0.5,
          right: (Math.max(...acrosses) + padX) / 2 + 0.5,
          // its head goes on above its bone
          top: 0.5 - (Math.max(...highs) + padY * 2.6) / 2,
          bottom: 0.5 - (Math.min(...highs) - padY) / 2,
          head: seen[BONE.Head][0] / 2 + 0.5,
        };
      },
    };
  };
