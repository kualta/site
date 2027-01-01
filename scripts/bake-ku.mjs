/**
 * Dresses Ku from a checkout of Flow's character editor and packs her for the scene behind the site:
 *   node scripts/bake-ku.mjs ~/Projects/flow/tune
 * The outfit is the one in the kualta.dev account's public `industries.flow.game.outfit` record.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { MeshoptSimplifier } from "meshoptimizer";

const source = process.argv[2];
if (!source) throw new Error("Usage: node scripts/bake-ku.mjs <tune checkout>");
const models = join(source, "viewer/resources");
const output = new URL("../src/assets/ku.bin", import.meta.url);

/** What the scene's shader colors each vertex by, in this order. */
const INKS = ["skin", "hair", "hoodie", "shorts", "glasses"];
/** What she wears, and how much of each mesh's detail is worth keeping at the size of a few dozen pixels. */
const PARTS = [
  ["LUNA12.7.glb", "head", "skin", 0.8],
  ["LUNA12.7.glb", "hair", "hair", 1],
  ["LUNA12.7.glb", "body_neck", "skin", 0.8],
  ...["l", "r"].flatMap((side) => [
    ["LUNA12.7.glb", `body_arm_lower_${side}`, "skin", 1],
    ["LUNA12.7.glb", `body_hand_${side}`, "skin", 0.22],
    ["LUNA12.7.glb", `body_leg_upper_${side}`, "skin", 1],
    ["LUNA12.7.glb", `body_leg_lower_${side}`, "skin", 1],
    ["LUNA12.7.glb", `body_foot_${side}`, "skin", 0.5],
  ]),
  ["LUNA12.7.glb", "cosmetic_tshirt", "hoodie", 0.6],
  ["LUNA12.7.glb", "cosmetic_shorts", "shorts", 1],
  ["models/cosmetics/LUNA_ears_long_swept.glb", "", "skin", 0.5],
  ["models/cosmetics/LUNA_glasses.glb", "", "glasses", 0.12],
];
/** The bones she keeps. Fingers and toe tips follow the nearest of these. */
const BONES = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"].concat(
  ["Left", "Right"].flatMap((side) =>
    ["Shoulder", "Arm", "ForeArm", "Hand", "UpLeg", "Leg", "Foot", "ToeBase"].map((bone) => side + bone),
  ),
);
const CLIPS = {
  Idle: 12,
  RunF: 20,
  Jump: 15,
  FlipF: 20,
  MeditationSittingEnter: 12,
  MeditationSittingLoop: 6,
  MeditationSittingExit: 12,
};
/**
 * Poses nobody recorded, set by pointing bones. Each is a moment of `Idle`, so she still breathes, with some bones
 * turned to point along a direction in her own space: x to her left, y up, z ahead. `at` runs from 0 to 1 over the clip.
 */
const wave = (at) => Math.sin(at * 2 * Math.PI);
/** how close the glass is to her lips: one slow sip in each round */
const sip = (at) => {
  const near = Math.min(Math.max((0.16 - Math.abs(at - 0.62)) / 0.08, 0), 1);
  return near * near * (3 - 2 * near);
};
const between = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const STAGED = {
  Courier: {
    rounds: 1,
    fps: 12,
    pointing: (at) => ({
      RightArm: [-0.86, 0.02, 0.28],
      RightForeArm: [-0.16 + 0.16 * wave(at), 0.97, 0.16],
      RightHand: [-0.05 + 0.2 * wave(at), 0.97, 0.1],
      LeftArm: [0.62, -0.7, 0.2],
      LeftForeArm: [-0.3, 0.05, 0.95],
      LeftHand: [-0.75, 0.05, 0.6],
      Neck: [0.05, 0.99, 0.05],
    }),
  },
  Throne: {
    rounds: 3,
    fps: 9,
    hips: [0, 0.69, -0.1],
    pointing: (at) => ({
      Spine: [0.03, 0.96, -0.24],
      Neck: [-0.03, 0.99, 0.02 - 0.12 * sip(at)],
      Head: [-0.06, 0.99, 0.04 - 0.16 * sip(at)],
      LeftUpLeg: [0.2, -0.05, 0.97],
      LeftLeg: [0.05, -0.99, 0.1],
      LeftFoot: [0.1, -0.35, 0.9],
      RightUpLeg: [0.3, 0.16, 0.94],
      RightLeg: [0.52, -0.72 - 0.05 * wave(at * 3), 0.42],
      RightFoot: [0.35, -0.45, 0.85],
      LeftArm: [0.5, -0.78, 0.28],
      LeftForeArm: [0.1, -0.1, 0.98],
      LeftHand: [0, -0.25, 0.96],
      RightArm: between([-0.62, -0.68, 0.36], [-0.5, -0.42, 0.72], sip(at)),
      RightForeArm: between([-0.2, 0.72, 0.66], [0.5, 0.82, 0.12], sip(at)),
      RightHand: between([-0.05, 0.75, 0.62], [0.72, 0.62, -0.1], sip(at)),
    }),
  },
};
const METRES = 1 / 8192;

const COMPONENTS = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const WIDTHS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readModel(path) {
  const file = readFileSync(join(models, path));
  const length = file.readUInt32LE(12);
  const json = JSON.parse(file.subarray(20, 20 + length).toString());
  const body = file.subarray(28 + length);
  const read = (index) => {
    const { bufferView, byteOffset = 0, componentType, count, type, normalized } = json.accessors[index];
    const view = json.bufferViews[bufferView];
    const Kind = COMPONENTS[componentType];
    const width = WIDTHS[type];
    const stride = view.byteStride ?? width * Kind.BYTES_PER_ELEMENT;
    const scale = normalized ? 1 / (2 ** (8 * Kind.BYTES_PER_ELEMENT) - 1) : 1;
    return Array.from({ length: count }, (_, i) => {
      const at = (view.byteOffset ?? 0) + byteOffset + i * stride;
      const row = new Kind(
        body.buffer.slice(body.byteOffset + at, body.byteOffset + at + width * Kind.BYTES_PER_ELEMENT),
      );
      return Array.from(row, (value) => value * scale);
    });
  };
  const parents = json.nodes.map(() => -1);
  for (const [i, node] of json.nodes.entries()) for (const child of node.children ?? []) parents[child] = i;
  return { json, read, parents, boneOf: (i) => json.nodes[i].name.replace(/^mixamorig[:_]/, "") };
}

// --- column-major matrices and quaternions, as few as the job needs
const multiply = (a, b) =>
  Array.from({ length: 16 }, (_, i) =>
    [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)] * b[(i >> 2) * 4 + k], 0),
  );
function compose([x, y, z, w], [tx, ty, tz], [sx, sy, sz] = [1, 1, 1]) {
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}
/** The matrix without its scale. */
function rigid(m) {
  const out = [...m];
  for (let c = 0; c < 3; c++) {
    const size = Math.hypot(m[c * 4], m[c * 4 + 1], m[c * 4 + 2]);
    for (let r = 0; r < 3; r++) out[c * 4 + r] /= size;
  }
  return out;
}
function invertRigid(m) {
  const t = [m[12], m[13], m[14]];
  const row = (r) => [m[r * 4], m[r * 4 + 1], m[r * 4 + 2]];
  const rows = [row(0), row(1), row(2)];
  const out = [
    rows[0][0],
    rows[1][0],
    rows[2][0],
    0,
    rows[0][1],
    rows[1][1],
    rows[2][1],
    0,
    rows[0][2],
    rows[1][2],
    rows[2][2],
    0,
  ];
  return [...out, ...rows.map((axis) => -(axis[0] * t[0] + axis[1] * t[1] + axis[2] * t[2])), 1];
}
/** The inverse of any affine matrix. */
function invert(m) {
  const scale = [0, 1, 2].map((c) => Math.hypot(m[c * 4], m[c * 4 + 1], m[c * 4 + 2]));
  const back = invertRigid(rigid(m));
  return back.map((value, i) => (i % 4 < 3 ? value / scale[i % 4] : value));
}
function quaternionOf(m) {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const sizes = [a - e - i, e - a - i, i - a - e, a + e + i].map((v) => Math.sqrt(Math.max(0, v + 1)) / 2);
  const most = sizes.indexOf(Math.max(...sizes));
  const s = 0.25 / sizes[most];
  const q = [
    [sizes[0], (b + d) * s, (g + c) * s, (f - h) * s],
    [(b + d) * s, sizes[1], (f + h) * s, (g - c) * s],
    [(g + c) * s, (f + h) * s, sizes[2], (b - d) * s],
    [(f - h) * s, (g - c) * s, (b - d) * s, sizes[3]],
  ][most];
  return q[3] < 0 ? q.map((v) => -v) : q;
}
const move = (m, [x, y, z], w = 1) => [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r] * w);

function worlds({ json, parents }, pose = new Map()) {
  const made = [];
  const world = (i) => {
    if (made[i]) return made[i];
    const node = { ...json.nodes[i], ...pose.get(i) };
    const own = compose(node.rotation ?? [0, 0, 0, 1], node.translation ?? [0, 0, 0], node.scale);
    made[i] = parents[i] < 0 ? own : multiply(world(parents[i]), own);
    return made[i];
  };
  return json.nodes.map((_, i) => world(i));
}

/** Every node's place at a moment of a clip. */
function poseAt(model, clip, seconds) {
  const pose = new Map();
  for (const { sampler, target } of clip.channels) {
    const { times, values } = sampler;
    let next = times.findIndex(([time]) => time > seconds);
    if (next < 0) next = times.length - 1;
    const last = Math.max(0, next - 1);
    const span = times[next][0] - times[last][0];
    const t = span > 0 ? Math.min(Math.max((seconds - times[last][0]) / span, 0), 1) : 0;
    const sign =
      target.path === "rotation" && values[last].reduce((sum, v, i) => sum + v * values[next][i], 0) < 0 ? -1 : 1;
    const mixed = values[last].map((v, i) => v * (1 - t) + values[next][i] * sign * t);
    const size = target.path === "rotation" ? Math.hypot(...mixed) : 1;
    pose.set(target.node, { ...pose.get(target.node), [target.path]: mixed.map((v) => v / size) });
  }
  return worlds(model, pose);
}

const body = readModel("LUNA12.7.glb");
const clips = new Map(
  body.json.animations.map(({ name, channels, samplers }) => [
    name,
    {
      channels: channels.map(({ target, sampler }) => ({
        target,
        sampler: { times: body.read(samplers[sampler].input), values: body.read(samplers[sampler].output) },
      })),
      seconds: Math.max(...samplers.map(({ input }) => body.json.accessors[input].max[0])),
    },
  ]),
);
const nodeOf = new Map(body.json.nodes.map((_, i) => [body.boneOf(i), i]));

/** The kept bone a bone moves with. */
function keptBone(name) {
  if (name === "Head.001") return "Head";
  let node = nodeOf.get(name);
  while (node >= 0 && !BONES.includes(body.boneOf(node))) node = body.parents[node];
  if (node === undefined || node < 0) throw new Error(`Nothing holds ${name}`);
  return body.boneOf(node);
}

const resting = poseAt(body, clips.get("Idle"), 0);
const skin = body.json.skins[0];
const unbind = body.read(skin.inverseBindMatrices);
/** Where each bone was when the meshes were fitted to it, in metres. */
const bindOf = new Map(skin.joints.map((node, i) => [body.boneOf(node), invert(unbind[i])]));

const vertices = { place: [], normal: [], ink: [], bones: [], weights: [] };
const indices = [];
await MeshoptSimplifier.ready;

for (const [path, name, ink, detail] of PARTS) {
  const model = path === "LUNA12.7.glb" ? body : readModel(path);
  const node = model.json.nodes.find((entry) => entry.mesh !== undefined && (!name || entry.name === name));
  const fitted = node.skin === undefined ? undefined : model.json.skins[node.skin];
  // A prop such as the glasses has no weights: it hangs from one bone, in one piece.
  const joints = fitted?.joints ?? [model.parents[model.json.nodes.indexOf(node)]];
  const binds = fitted
    ? model.read(fitted.inverseBindMatrices)
    : [compose(node.rotation, node.translation, node.scale)];
  const [{ attributes, indices: triangles }] = model.json.meshes[node.mesh].primitives;
  const positions = model.read(attributes.POSITION);
  const normals = model.read(attributes.NORMAL);
  const jointRows = fitted ? model.read(attributes.JOINTS_0) : positions.map(() => [0]);
  const weightRows = fitted ? model.read(attributes.WEIGHTS_0) : positions.map(() => [1]);
  const made = positions.map((position, v) => {
    const held = new Map();
    let place = [0, 0, 0];
    let normal = [0, 0, 0];
    for (const [k, weight] of weightRows[v].entries()) {
      if (weight <= 0) continue;
      const joint = jointRows[v][k];
      const bone = model.boneOf(joints[joint]);
      const kept = keptBone(bone);
      held.set(kept, (held.get(kept) ?? 0) + weight);
      // A finger is set in its resting curl for good, and from then on it moves with the hand.
      let fix = multiply(bindOf.get(bone) ?? bindOf.get(kept), binds[joint]);
      if (kept !== bone && bone !== "Head.001") {
        const curl = multiply(invert(resting[nodeOf.get(kept)]), resting[nodeOf.get(bone)]);
        fix = multiply(multiply(bindOf.get(kept), curl), binds[joint]);
      }
      place = move(fix, position).map((value, axis) => place[axis] + value * weight);
      normal = move(fix, normals[v], 0).map((value, axis) => normal[axis] + value * weight);
    }
    // the hoodie was modelled inside out
    const size = (Math.hypot(...normal) || 1) * (ink === "hoodie" ? -1 : 1);
    const top = [...held].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = top.reduce((sum, [, weight]) => sum + weight, 0);
    return { place, normal: normal.map((n) => n / size), held: top.map(([bone, w]) => [bone, w / total]) };
  });
  // Seams repeat a vertex, and the simplifier takes each copy for an edge it has to keep.
  const unique = new Map();
  const merged = [];
  const remap = made.map((vertex) => {
    const key = vertex.place.map((v) => Math.round(v / METRES)).join();
    if (!unique.has(key)) {
      unique.set(key, merged.length);
      merged.push({ ...vertex, normal: [0, 0, 0] });
    }
    const index = unique.get(key);
    merged[index].normal = merged[index].normal.map((n, axis) => n + vertex.normal[axis]);
    return index;
  });
  const flat = model.read(triangles).map(([i]) => remap[i]);
  const target = Math.ceil((flat.length * detail) / 3) * 3;
  const [kept] = MeshoptSimplifier.simplify(
    new Uint32Array(flat),
    new Float32Array(merged.flatMap((v) => v.place)),
    3,
    target,
    0.2,
  );
  const used = new Map();
  for (const index of kept) {
    if (!used.has(index)) {
      used.set(index, vertices.ink.length);
      const { place, normal, held } = merged[index];
      const size = Math.hypot(...normal) || 1;
      vertices.place.push(...place.map((v) => Math.round(v / METRES)));
      vertices.normal.push(...normal.map((n) => Math.round((n / size) * 127)));
      vertices.ink.push(INKS.indexOf(ink));
      const bytes = [0, 1, 2, 3].map((k) => Math.round((held[k]?.[1] ?? 0) * 255));
      bytes[0] += 255 - bytes.reduce((a, b) => a + b);
      vertices.weights.push(...bytes);
      vertices.bones.push(...[0, 1, 2, 3].map((k) => (held[k] ? BONES.indexOf(held[k][0]) : 0)));
    }
    indices.push(used.get(index));
  }
  console.log(`${name || path}: ${flat.length / 3} -> ${kept.length / 3} triangles`);
}

const bones = BONES.map((name) => {
  const parent = BONES.indexOf(name === "Hips" ? "" : keptBone(body.boneOf(body.parents[nodeOf.get(name)])));
  const bind = rigid(bindOf.get(name));
  return { name, parent, bind };
});
const local = (world, { name, parent }) => {
  const own = rigid(world[nodeOf.get(name)]);
  return parent < 0 ? own : multiply(invertRigid(rigid(world[nodeOf.get(BONES[parent])])), own);
};
const offsets = bones.map((bone) => local(resting, bone).slice(12, 15));
const turns = [];
const hips = [];
/** Turns bones, and all that hangs from them, until each points the way it is told to. */
function point(world, { pointing, hips: seat }, at) {
  const names = pointing(at);
  const set = bones.map((bone) => local(world, bone));
  if (seat) set[0].splice(12, 3, ...seat);
  const made = [...world];
  for (const [i, { name, parent }] of bones.entries()) {
    let turned = parent < 0 ? set[i] : multiply(made[nodeOf.get(BONES[parent])], set[i]);
    if (names[name]) {
      const size = Math.hypot(...names[name]);
      const to = names[name].map((v) => v / size);
      const from = turned.slice(4, 7);
      const [x, y, z] = [
        from[1] * to[2] - from[2] * to[1],
        from[2] * to[0] - from[0] * to[2],
        from[0] * to[1] - from[1] * to[0],
      ];
      const w = 1 + from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
      const even = Math.hypot(x, y, z, w);
      const place = turned.slice(12, 15);
      turned = multiply(
        compose(
          [x, y, z, w].map((v) => v / even),
          [0, 0, 0],
        ),
        turned,
      );
      turned.splice(12, 3, ...place);
    }
    made[nodeOf.get(name)] = turned;
  }
  return made;
}
const recorded = Object.entries(CLIPS).map(([name, fps]) => {
  const clip = clips.get(name);
  return { name, fps, seconds: clip.seconds, pose: (at) => poseAt(body, clip, clip.seconds * at) };
});
const idle = clips.get("Idle");
const staged = Object.entries(STAGED).map(([name, { rounds, fps, ...stage }]) => ({
  name,
  fps,
  seconds: idle.seconds * rounds,
  pose: (at) => point(poseAt(body, idle, idle.seconds * ((at * rounds) % 1)), stage, at),
}));
const shots = [...recorded, ...staged].map(({ name, fps, seconds, pose }) => {
  const frames = Math.round(seconds * fps) + 1;
  for (let frame = 0; frame < frames; frame++) {
    const world = pose(frame / (frames - 1));
    for (const bone of bones)
      turns.push(
        ...quaternionOf(local(world, bone))
          .slice(0, 3)
          .map((v) => Math.round(v * 32767)),
      );
    hips.push(...world[nodeOf.get("Hips")].slice(12, 15).map((v) => Math.round(v / METRES)));
  }
  return { name, frames, seconds: Number(seconds.toFixed(3)) };
});

/** Each column of numbers as its steps from one row to the next, which pack far better than the numbers. */
function steps(values, width) {
  return values.map((value, i) => (i < width ? value : value - values[i - width]));
}
const round = (values) => values.map((v) => Number(v.toFixed(5)));
const header = Buffer.from(
  JSON.stringify({
    vertices: vertices.ink.length,
    indices: indices.length,
    bones: bones.map(({ parent, bind }, i) => ({
      parent,
      offset: round(offsets[i]),
      bind: round([...quaternionOf(bind), ...bind.slice(12, 15)]),
    })),
    clips: shots,
  }),
);
const padded = Buffer.concat([header, Buffer.alloc((4 - (header.length % 4)) % 4, " ")]);
const size = Buffer.alloc(4);
size.writeUInt32LE(padded.length);
const sections = [
  Int16Array.from(vertices.place),
  Uint16Array.from(indices),
  Int16Array.from(steps(turns, bones.length * 3)),
  Int16Array.from(steps(hips, 3)),
  Int8Array.from(vertices.normal),
  Uint8Array.from(vertices.ink),
  Uint8Array.from(vertices.bones),
  Uint8Array.from(vertices.weights),
].map((section) => Buffer.from(section.buffer));
const packed = gzipSync(Buffer.concat([size, padded, ...sections]), { level: 9 });
writeFileSync(output, packed);
console.log(
  `${vertices.ink.length} vertices, ${indices.length / 3} triangles, ${(packed.length / 1024).toFixed(1)} KB`,
);
