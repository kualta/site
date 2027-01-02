import { CREST, NOISE, TONE } from "@flow-industries/ui/webgl";

/** One block of numbers every shader reads: the camera, the light and where Ku is. Filled in by `scene.ts`. */
const WORLD = `
precision highp float;
layout(std140) uniform World {
  mat4 lens;      // world to screen
  vec4 eye;       // xyz, and the horizon's height on screen
  vec4 aim;       // the camera's sine and cosine of yaw, its field of view across and up
  vec4 light;     // towards the sun or the moon, and how dark it is
  vec4 beam;      // the light's color, and the time in seconds
  vec4 high;      // the sky overhead, and how much snow lies
  vec4 low;       // the sky at the horizon, and whether this is the lake's mirror
  vec4 shade;     // what lights the shadows
  vec4 ku;        // its feet, and how far the grass makes way
};
#define NIGHT light.w
#define TIME beam.w
#define SNOW high.w
#define MIRROR low.w
const float LAKE = -13.0;
`;

const HEIGHT = `
float fbm(vec2 p) {
  float sum = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { sum += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.7; a *= 0.5; }
  return sum;
}
/** Where the valley runs: it winds, so the eye can follow it into the distance. */
float bend(float far) { return 26.0 * sin(far * 0.006 + 0.4) * smoothstep(40.0, 260.0, far) + far * 0.10; }
/** The hill Ku stands on, without the bumps. \`knoll\` in views.ts is the same. */
float knoll(vec2 p) {
  float far = max(-p.y, 0.0);
  return -0.0016 * p.x * p.x - 0.010 * p.y * p.y * step(0.0, p.y) - 17.0 * smoothstep(1.0, 62.0, far);
}
float height(vec2 p) {
  float far = -p.y;
  float side = abs(p.x - bend(max(far, 0.0)));
  float h = knoll(p);
  // level along the hill, where Ku has its places
  float away = smoothstep(9.0, 40.0, length(vec2(max(abs(p.x) - 32.0, 0.0), p.y)));
  h += (fbm(p * 0.11) - 0.47) * 2.2 * away;
  // banks that rise on both sides of the water and close in with distance
  float bank = smoothstep(26.0 + far * 0.07, 100.0 + far * 0.27, side + (fbm(p * 0.012 + 4.0) - 0.5) * 70.0);
  float hills = fbm(p * 0.009 + 1.3);
  h += bank * smoothstep(20.0, 130.0, far) * (18.0 + 58.0 * hills);
  // the far end of the lake, then ranges behind ranges
  float shore = smoothstep(420.0, 820.0, far + 0.5 * side + 120.0 * (fbm(p * 0.006) - 0.5));
  h += shore * (16.0 + 34.0 * fbm(p * 0.0052 + 7.0));
  float open = smoothstep(0.02, 0.42, side / max(far, 1.0));
  float range = smoothstep(760.0, 1900.0, far + side * 0.4) * (0.16 + 0.84 * open) + 0.55 * smoothstep(2300.0, 3300.0, far);
  float ridge = crest(p * 0.00125 + 2.0) * 0.72 + crest(p * 0.0031 + 5.0) * 0.28;
  h += range * 1250.0 * ridge * ridge * (0.55 + 0.75 * fbm(p * 0.0046));
  return h;
}`;

const SKY = `
uniform highp sampler3D puffs;
float billow(vec2 p, float seed) {
  return texture(puffs, vec3(p, seed)).r * 0.62 + texture(puffs, vec3(p * 2.3, seed + 0.3)).r * 0.26 + texture(puffs, vec3(p * 5.1, seed + 0.6)).g * 0.16;
}
/** Tall clouds standing on the horizon: how solid, and how lit. */
vec2 heap(vec2 at, float scale, float base, float tall, float seed, float drift) {
  vec2 p = vec2(at.x + TIME * drift, at.y) * scale;
  float crown = texture(puffs, vec3(p.x * 0.33 + seed, 0.37, seed)).b;
  float top = base + tall * smoothstep(0.38, 0.72, crown);
  float shape = billow(p, seed) * 1.08;
  float rise = (at.y - base) / max(top - base, 0.01);
  float solid = shape - 0.30 - 0.62 * smoothstep(0.15, 1.25, rise) - 0.5 * smoothstep(0.1, -0.25, rise);
  solid -= 0.6 * (1.0 - smoothstep(0.37, 0.50, crown));
  vec2 towards = normalize(vec2(dot(light.xyz, vec3(aim.y, 0.0, aim.x)), light.y + 0.25)) * 0.055;
  float lit = shape - billow(p + towards * scale, seed);
  return vec2(smoothstep(0.0, 0.06, solid), smoothstep(0.08, 0.95, 0.40 + lit * 3.6 + 0.42 * rise));
}
vec3 sky(vec3 dir, bool isSharp) {
  float up = max(dir.y, 0.0);
  float glow = max(dot(dir, light.xyz), 0.0);
  vec3 c = mix(low.rgb, high.rgb, pow(smoothstep(-0.02, 0.50, up), 0.72));
  c += beam.rgb * mix(vec3(0.13) * pow(glow, 8.0) + 0.20 * pow(glow, 40.0), vec3(0.035) * pow(glow, 14.0) + 0.06 * pow(glow, 160.0), NIGHT);
  vec2 at = vec2(atan(dir.x, -dir.z), dir.y);
  if (NIGHT > 0.01 && isSharp) {
    float band = fbm(at * vec2(2.2, 3.4) + vec2(at.y * 2.6, 1.0));
    float milk = exp(-pow((at.y - 0.34 - at.x * 0.42) * 4.2, 2.0)) * band;
    c += NIGHT * vec3(0.045, 0.055, 0.095) * milk;
    vec2 cell = floor(at * 92.0);
    vec2 star = hash2(cell);
    vec2 off = fract(at * 92.0) - 0.25 - star * 0.5;
    float big = step(0.985 - 0.05 * milk, hash(cell + 9.1));
    float blink = 0.72 + 0.28 * sin(TIME * (0.6 + star.x * 2.0) + star.y * 40.0);
    c += NIGHT * big * blink * smoothstep(0.20 + 0.14 * star.y, 0.0, length(off)) * mix(vec3(0.75, 0.86, 1.3), vec3(1.2, 0.95, 0.85), star.x) * smoothstep(0.03, 0.2, up);
    float disc = acos(clamp(dot(dir, light.xyz), -1.0, 1.0));
    vec3 across = normalize(cross(light.xyz, vec3(0.0, 1.0, 0.0)));
    vec2 face = vec2(dot(dir, across), dot(dir, cross(across, light.xyz))) / 0.034;
    float seas = smoothstep(0.35, 0.7, fbm(face * 1.5 + 5.0));
    c = mix(c, vec3(1.15, 1.12, 1.02) * (1.0 - 0.34 * seas), NIGHT * smoothstep(0.035, 0.032, disc));
  }
  vec3 cream = mix(vec3(1.30, 1.12, 0.96), vec3(0.19, 0.27, 0.47), NIGHT);
  vec3 dusk = mix(vec3(0.40, 0.46, 0.70), vec3(0.020, 0.036, 0.092), NIGHT);
  vec2 back = heap(at, 0.95, 0.030, 0.20, 0.13, 0.0011);
  c = mix(c, mix(mix(dusk, low.rgb, 0.55), mix(cream, low.rgb, 0.38), back.y), back.x * 0.9);
  vec2 front = heap(at + vec2(1.05, 0.0), 0.62, 0.050, 0.40, 0.71, 0.0019);
  c = mix(c, mix(dusk, cream, front.y), front.x);
  float wisp = smoothstep(0.50, 0.86, texture(puffs, vec3(at.x * 0.5 + TIME * 0.0012, at.y * 2.1, 0.5)).b) * smoothstep(0.25, 0.6, up);
  c = mix(c, cream, wisp * mix(0.24, 0.34, NIGHT));
  // haze where the sky meets the land
  return mix(c, low.rgb, exp(-up * 24.0) * 0.6);
}`;

const LIGHT = `
/** Shadows of the clouds, sliding over the land. */
float overcast(vec2 p) {
  return mix(1.0, 0.42, smoothstep(0.44, 0.66, noise(p * 0.011 + vec2(TIME * 0.022, -TIME * 0.012)) * 0.7 + noise(p * 0.027 + TIME * 0.02) * 0.3));
}
/** What stands on the hill, as round shapes that are near enough for a shadow. */
const vec3 ROCK = vec3(0.16, 0.2, -0.22), ROCK_SIZE = vec3(1.2, 0.5, 0.95);
const vec3 PIANO = vec3(16.58, 0.6, -0.63), PIANO_SIZE = vec3(1.2, 0.3, 0.95);
const vec3 THRONE = vec3(-17.0, 0.4, -0.25), THRONE_SIZE = vec3(0.6, 1.5, 0.45);
/** Whether the way to the light passes something round. */
float past(vec3 p, vec3 middle, vec3 size) {
  vec3 from = (p - middle) / size, way = light.xyz / size;
  float near = max(-dot(from, way) / dot(way, way), 0.0);
  return smoothstep(0.82, 1.12, length(from + way * near));
}
/** Its shadow: how far the way to the light passes from its spine. */
float beside(vec3 p) {
  vec3 a = ku.xyz + vec3(0.0, 0.1, 0.0), b = ku.xyz + vec3(0.0, 1.55, 0.0);
  vec3 u = b - a, w = a - p;
  float uu = dot(u, u), ul = dot(u, light.xyz), uw = dot(u, w), lw = dot(light.xyz, w);
  float s = clamp((ul * lw - uw) / max(uu - ul * ul, 0.001), 0.0, 1.0);
  float t = max(dot(w + u * s, light.xyz), 0.0);
  float gap = length(w + u * s - light.xyz * t);
  return smoothstep(0.14, 0.34, gap) * past(p, ROCK, ROCK_SIZE) * past(p, PIANO, PIANO_SIZE) * past(p, THRONE, THRONE_SIZE);
}
/** How much of the sky the ground sees from under something. */
float open(vec3 p, vec3 middle, vec3 size) {
  return 1.0 - 0.55 * smoothstep(1.35, 0.7, length((p - middle) / size));
}
float openness(vec3 p) {
  return open(p, ROCK, ROCK_SIZE) * open(p, PIANO - vec3(0.0, 0.5, 0.0), PIANO_SIZE * vec3(1.0, 2.4, 1.0)) * open(p, THRONE, THRONE_SIZE);
}
vec3 haze(vec3 c, vec3 p) {
  vec3 to = p - eye.xyz;
  float far = length(to);
  vec3 dir = to / far;
  float thick = 1.0 - exp(-far * mix(0.00040, 0.00044, NIGHT));
  // mist that lies on the water
  float mist = exp(-max(p.y - LAKE, 0.0) * 0.06) * (1.0 - exp(-max(far - 110.0, 0.0) * 0.0021));
  vec3 air = mix(low.rgb, high.rgb, mix(0.34, 0.22, NIGHT)) * mix(0.92, 1.0, NIGHT) + beam.rgb * 0.16 * pow(max(dot(dir, light.xyz), 0.0), 6.0) * (1.0 - 0.6 * NIGHT);
  return mix(c, air, clamp(thick + mist * 0.55 * (1.0 - thick), 0.0, 1.0));
}`;

const HEAD = `#version 300 es
${WORLD}
${NOISE}
${CREST}
${HEIGHT}`;
const VERTEX = `${HEAD}
vec4 onScreen(vec3 p) {
  if (MIRROR > 0.5) p.y = 2.0 * LAKE - p.y;
  return lens * vec4(p, 1.0);
}`;
const FRAGMENT = `${HEAD}
${TONE}
${SKY}
${LIGHT}
out vec4 result;`;

export const LAND_VERTEX = `${VERTEX}
layout(location = 0) in vec2 spot; // how far round and how far out
out vec3 at;
out vec3 facing;
void main() {
  float reach = 1.2 * exp(spot.y * 8.1);
  float turn = (spot.x - 0.5) * 2.5;
  vec2 p = vec2(0.0, 15.0) + vec2(sin(turn), -cos(turn)) * reach;
  float e = 0.35 + reach * 0.012;
  float h = height(p);
  at = vec3(p.x, h, p.y);
  facing = normalize(vec3(h - height(p + vec2(e, 0.0)), e, h - height(p + vec2(0.0, e))));
  gl_Position = onScreen(at);
}`;

const GROUND = `
vec3 meadow(vec2 p) {
  float dryness = fbm(p * 0.16);
  vec3 c = mix(vec3(0.075, 0.150, 0.040), vec3(0.185, 0.235, 0.060), smoothstep(0.28, 0.68, dryness));
  return mix(c, vec3(0.060, 0.150, 0.085), smoothstep(0.5, 0.8, fbm(p * 0.05 + 8.0)) * 0.6);
}`;

export const LAND_FRAGMENT = `${FRAGMENT}
${GROUND}
in vec3 at;
in vec3 facing;
void main() {
  if (MIRROR > 0.5 && at.y < LAKE - 0.3) discard;
  vec3 n = normalize(facing);
  float far = length(at - eye.xyz);
  float grain = fbm(at.xz * 1.7);
  float clumps = noise(at.xz * 0.16) * 0.6 + noise(at.xz * 0.41) * 0.4;
  vec3 c = meadow(at.xz) * (0.75 + 0.5 * grain);
  float wood = smoothstep(30.0, 240.0, far) * smoothstep(0.36, 0.52, fbm(at.xz * 0.021 + 2.0));
  c = mix(c, mix(vec3(0.016, 0.046, 0.030), vec3(0.050, 0.100, 0.044), clumps), wood * 0.92);
  float bare = smoothstep(0.90, 0.72, n.y) * smoothstep(300.0, 900.0, far);
  c = mix(c, vec3(0.135, 0.130, 0.140) * (0.7 + 0.6 * clumps), bare);
  // gullies and ledges the mesh is too coarse for
  vec2 crag = vec2(fbm(at.xz * 0.030) - fbm(at.xz * 0.030 + vec2(0.35, 0.0)), fbm(at.xz * 0.030) - fbm(at.xz * 0.030 + vec2(0.0, 0.35)));
  float ledges = fbm(vec2(at.y * 0.075, dot(at.xz, vec2(0.011, 0.009))));
  n = normalize(n + bare * vec3(crag.x * 3.4, (ledges - 0.47) * 0.9, crag.y * 3.4));
  c *= mix(1.0, 0.62 + 0.8 * ledges, bare);
  float peak = smoothstep(150.0, 300.0, at.y + 150.0 * (fbm(at.xz * 0.012) - 0.5)) * smoothstep(0.42, 0.62, n.y);
  float cover = max(peak, SNOW * smoothstep(0.50, 0.74, n.y + 0.28 * grain));
  c = mix(c, vec3(0.74, 0.79, 0.88), cover);
  float sand = smoothstep(1.4, 0.2, at.y - LAKE) * smoothstep(30.0, 60.0, far);
  c = mix(c, vec3(0.20, 0.175, 0.13), sand * 0.7 * (1.0 - cover));
  n = normalize(n + vec3(noise(at.xz * 0.20) - 0.5, 0.0, noise(at.zx * 0.20 + 5.0) - 0.5) * 0.9 * wood);
  float sun = max(dot(n, light.xyz), 0.0) * overcast(at.xz) * beside(at);
  vec3 lit = c * (beam.rgb * sun + shade.rgb * (0.62 + 0.38 * n.y) * openness(at));
  result = vec4(tone(haze(lit, at)), 1.0);
}`;

export const WATER_VERTEX = `${VERTEX}
out vec3 at;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  at = vec3((corner.x - 0.5) * 2400.0, LAKE, -18.0 - corner.y * 1500.0);
  gl_Position = onScreen(at);
}`;

export const WATER_FRAGMENT = `${FRAGMENT}
uniform sampler2D mirror;
in vec3 at;
void main() {
  vec3 to = at - eye.xyz;
  float far = length(to);
  vec3 dir = to / far;
  float calm = 1.0 / (1.0 + far * 0.010);
  vec2 wave = at.xz * vec2(0.34, 0.75);
  vec2 tilt = vec2(noise(wave + TIME * vec2(0.22, 0.5)) - 0.5, noise(wave * 1.9 - TIME * vec2(0.3, 0.62) + 9.0) - 0.5);
  float gust = smoothstep(0.35, 0.75, noise(at.xz * 0.016 + TIME * 0.03));
  tilt *= (0.03 + 0.055 * gust) * (0.35 + calm);
  vec3 n = normalize(vec3(tilt.x, 1.0, tilt.y));
  vec3 back = reflect(dir, n);
  back.y = abs(back.y);
  vec3 c = sky(back, false);
  vec2 seen = gl_FragCoord.xy / vec2(textureSize(mirror, 0)) * MIRROR_SCALE + tilt * vec2(0.5, 1.6);
  vec4 shown = texture(mirror, seen);
  vec3 land = shown.rgb * shown.rgb * (0.9 + 0.1 * shown.rgb);
  c = mix(c, land * 0.92, shown.a);
  float edge = pow(1.0 - max(dot(n, -dir), 0.0), 4.0);
  c = mix(mix(vec3(0.016, 0.060, 0.066), vec3(0.004, 0.011, 0.028), NIGHT), c, 0.30 + 0.70 * edge);
  float spark = pow(max(dot(back, light.xyz), 0.0), mix(190.0, 130.0, NIGHT));
  c += beam.rgb * spark * mix(0.9, 1.5, NIGHT);
  vec3 open = haze(c, at);
  result = vec4(tone(mix(c, open, 0.75)), 1.0);
}`.replace("MIRROR_SCALE", "0.5");

/** Conifers: three skirts of a cone each, on the banks and along the far shore. */
export const TREE_VERTEX = `${VERTEX}
out vec3 at;
out vec3 facing;
out vec2 tint;
void main() {
  float id = float(gl_InstanceID);
  vec2 r = hash2(vec2(id, 3.7)), q = hash2(vec2(id, 11.3));
  float far = mix(58.0, 620.0, pow(r.y, 1.5));
  float side = (30.0 + far * 0.10 + q.x * (40.0 + far * 0.42)) * (r.x < 0.5 ? -1.0 : 1.0);
  vec2 p = vec2(bend(far) + side, -far);
  if (far > 330.0) p.x = bend(far) + (r.x - 0.5) * far * 1.5;
  float grove = smoothstep(0.40, 0.52, fbm(p * 0.021 + 2.0));
  float h = height(p);
  float size = (5.0 + 7.5 * q.y) * grove * step(LAKE + 1.2, h);
  int tier = gl_VertexID / 18;
  int face = (gl_VertexID % 18) / 3;
  int corner = gl_VertexID % 3;
  float turn = (float(face) + (corner == 2 ? 1.0 : 0.0)) * 1.0472 + q.x * 6.0;
  float base = 0.10 + float(tier) * 0.25;
  float wide = 0.25 - 0.065 * float(tier);
  vec3 local = corner == 0 ? vec3(0.0, base + 0.42, 0.0) : vec3(cos(turn) * wide, base, sin(turn) * wide);
  facing = normalize(vec3(cos(turn), 0.55, sin(turn)));
  at = vec3(p.x, h - 0.3, p.y) + local * size;
  at.x += sin(TIME * 1.1 + id) * 0.012 * size * local.y;
  tint = vec2(q.y, local.y);
  gl_Position = onScreen(at);
}`;

export const TREE_FRAGMENT = `${FRAGMENT}
in vec3 at;
in vec3 facing;
in vec2 tint;
void main() {
  vec3 c = mix(vec3(0.016, 0.052, 0.036), vec3(0.060, 0.105, 0.040), tint.x) * (0.45 + 0.85 * tint.y);
  c = mix(c, vec3(0.72, 0.78, 0.88), SNOW * 0.62 * smoothstep(0.2, 0.9, tint.y + 0.35 * noise(at.xz * 3.0)));
  vec3 n = normalize(facing);
  float sun = max(dot(n, light.xyz) * 0.8 + 0.2, 0.0) * overcast(at.xz);
  result = vec4(tone(haze(c * (beam.rgb * sun + shade.rgb * 0.8), at)), 1.0);
}`;

const BLADE = `
/** Where a blade grows, how tall it is, and how the wind and Ku push its tip. */
vec3 rootOf(float id, out vec2 r) {
  r = hash2(vec2(id, 0.5));
  vec2 q = hash2(vec2(id, 21.9));
  // closer to the camera's path they stand closer together
  // the same strip of blades follows the camera, each where it would have been anyway
  float across = (fract(r.x - eye.x / 46.0) - 0.5) * 46.0;
  vec2 p = vec2(eye.x + across, 11.0 - 27.0 * pow(r.y, 0.9));
  p += (q - 0.5) * 0.3;
  r = q;
  return vec3(p.x, height(p), p.y);
}
vec2 swayOf(vec3 root, float id) {
  float gust = noise(root.xz * 0.20 + vec2(TIME * 0.62, TIME * 0.28));
  vec2 sway = vec2(0.20, 0.07) * (gust * 1.9 - 0.45) + 0.03 * vec2(sin(TIME * 2.6 + id), cos(TIME * 2.1 + id * 1.7));
  vec2 away = root.xz - ku.xz;
  float near = length(away);
  return sway + away / max(near, 0.05) * smoothstep(0.75, 0.1, near) * 0.42 * ku.w;
}`;

export const GRASS_VERTEX = `${VERTEX}
${BLADE}
out vec3 at;
out vec2 blade;
out float tall;
void main() {
  float id = float(gl_InstanceID);
  vec2 r;
  vec3 root = rootOf(id, r);
  float lush = smoothstep(0.2, 0.75, fbm(root.xz * 0.35 + 2.0));
  tall = mix(0.13, 0.36, lush) * (0.65 + 0.7 * r.x) * (1.0 - 0.34 * SNOW);
  tall *= 1.0 - 0.6 * ku.w * smoothstep(0.7, 0.25, length(root.xz - ku.xz));
  float up = gl_VertexID < 2 ? 0.0 : gl_VertexID < 4 ? 0.55 : 1.0;
  float wide = (gl_VertexID == 4 ? 0.0 : (gl_VertexID & 1) == 0 ? -1.0 : 1.0) * mix(0.022, 0.016, up);
  float turn = r.y * 3.1416;
  vec2 lean = swayOf(root, id) + (r - 0.5) * 0.22;
  float far = length(root - eye.xyz);
  wide *= 1.0 + far * 0.05;
  at = root + vec3(cos(turn) * wide, tall * up, sin(turn) * wide);
  at.xz += lean * up * up * tall * 2.2;
  at.y -= dot(lean, lean) * up * tall * 0.7;
  blade = vec2(up, hash(vec2(id, 5.5)));
  gl_Position = onScreen(at);
}`;

export const GRASS_FRAGMENT = `${FRAGMENT}
${GROUND}
in vec3 at;
in vec2 blade;
in float tall;
void main() {
  vec3 c = meadow(at.xz) * mix(0.45, 1.5, blade.x) * (0.82 + 0.36 * blade.y);
  c *= mix(vec3(1.0), vec3(1.35, 1.12, 0.8), step(0.9, blade.y));
  c = mix(c, vec3(0.76, 0.82, 0.92), SNOW * smoothstep(0.35, 0.95, blade.x + 0.25 * blade.y));
  float shadow = overcast(at.xz) * beside(at);
  // light shines through a blade from behind it
  float through = pow(max(dot(normalize(at - eye.xyz), light.xyz), 0.0), 2.0) * blade.x;
  float sun = (0.52 + 0.95 * through) * mix(0.5, 1.0, blade.x) * shadow;
  result = vec4(tone(haze(c * (beam.rgb * sun + shade.rgb * mix(0.45, 1.0, blade.x) * openness(at)), at)), 1.0);
}`;

export const FLOWER_VERTEX = `${VERTEX}
${BLADE}
uniform float dotSize;
out vec3 at;
out float kind;
void main() {
  float id = float(gl_VertexID) + 70000.0;
  vec2 r;
  vec3 root = rootOf(id, r);
  float bed = smoothstep(0.50, 0.62, fbm(root.xz * 0.30 + 11.0)) * (1.0 - SNOW);
  float tall = 0.24 + 0.20 * r.x;
  vec2 lean = swayOf(root, id);
  at = root + vec3(lean.x * tall * 2.0, tall, lean.y * tall * 2.0);
  kind = r.y;
  gl_Position = onScreen(at);
  gl_PointSize = bed * max(dotSize * (0.055 + 0.03 * r.x) / gl_Position.w, 1.0);
  if (bed < 0.3) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

export const FLOWER_FRAGMENT = `${FRAGMENT}
in vec3 at;
in float kind;
void main() {
  vec3 c = kind < 0.55 ? vec3(0.86, 0.84, 0.80) : kind < 0.85 ? vec3(0.84, 0.36, 0.56) : vec3(0.52, 0.42, 0.82);
  float sun = (0.62 + 0.3 * NIGHT) * overcast(at.xz) * beside(at);
  result = vec4(tone(haze(c * (beam.rgb * sun + shade.rgb), at)), 1.0);
}`;

/** What floats in the air: snow in winter, otherwise fireflies by night and seeds by day. */
export const MOTE_VERTEX = `${VERTEX}
uniform float dotSize;
out float glow;
void main() {
  float id = float(gl_VertexID);
  vec2 r = hash2(vec2(id, 1.5)), q = hash2(vec2(id, 7.5));
  vec3 box = mix(vec3(18.0, 3.0, 11.0), vec3(26.0, 11.0, 16.0), SNOW);
  vec3 drift = mix(vec3(0.22, 0.05, 0.06), vec3(0.35, -0.85 - 0.5 * r.x, 0.10), SNOW) * TIME;
  drift += vec3(sin(TIME * 0.7 + r.x * 40.0), 0.6 * sin(TIME * 0.9 + q.x * 30.0), cos(TIME * 0.6 + r.y * 40.0)) * 0.35;
  vec3 middle = vec3(eye.x, mix(1.6, 4.0, SNOW), eye.z - 7.5);
  vec3 p = middle + (fract((vec3(r, q.x) * box + drift - middle) / box) - 0.5) * box;
  float blink = smoothstep(0.1, 0.9, sin(TIME * (0.8 + q.y) + q.x * 50.0) * 0.5 + 0.5);
  glow = mix(mix(0.5, blink, NIGHT) * step(id, 70.0), 0.9, SNOW);
  gl_Position = onScreen(p);
  gl_PointSize = max(dotSize * mix(mix(0.035, 0.075, NIGHT), 0.06 + 0.04 * q.y, SNOW) / gl_Position.w, 1.6);
}`;

export const MOTE_FRAGMENT = `#version 300 es
${WORLD}
in float glow;
out vec4 result;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float soft = mix(exp(-d * d * 5.0), smoothstep(1.0, 0.7, d), SNOW);
  vec3 c = mix(mix(vec3(1.0, 0.97, 0.86), vec3(1.0, 0.93, 0.42), NIGHT), mix(vec3(1.0), vec3(0.78, 0.86, 1.0), NIGHT), SNOW);
  result = vec4(c, 1.0) * soft * glow * mix(0.8, 1.0, NIGHT);
}`;

/** Whatever stands on the hill: shaded in two tones with a bright edge towards the light. */
const FIGURE = `
vec3 paint(vec3 c, vec3 n, vec3 p, float sheen) {
  vec3 to = normalize(eye.xyz - p);
  float key = dot(n, light.xyz);
  float band = smoothstep(-0.02, 0.16, key) * 0.75 + smoothstep(0.35, 0.75, key) * 0.25;
  float fill = 0.60 + 0.26 * n.y + 0.34 * dot(n, to);
  float rim = pow(1.0 - max(dot(n, to), 0.0), 2.4) * smoothstep(-0.55, 0.4, key);
  vec3 lit = c * (beam.rgb * band * 0.85 + mix(shade.rgb, vec3(dot(shade.rgb, vec3(0.33))), 0.45) * fill * mix(1.9, 4.2, NIGHT));
  return lit + beam.rgb * rim * (0.10 + 0.5 * c + sheen) * mix(0.55, 0.8, NIGHT);
}`;

export const KU_VERTEX = `${VERTEX}
layout(location = 0) in vec3 place;
layout(location = 1) in vec3 normal;
layout(location = 2) in float ink;
layout(location = 3) in uvec4 bones;
layout(location = 4) in vec4 weights;
uniform vec4 pose[66];
uniform float line;
out vec3 at;
out vec3 facing;
flat out int dye;
void main() {
  vec4 p = vec4(place * 4.0, 1.0);
  at = vec3(0.0);
  facing = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    int b = int(bones[i]) * 3;
    mat3x4 m = mat3x4(pose[b], pose[b + 1], pose[b + 2]);
    at += (p * m) * weights[i];
    facing += (vec4(normal, 0.0) * m) * weights[i];
  }
  dye = int(ink);
  // its outline is itself again, a little larger and seen from the inside; the glasses are a line already
  if (dye < 4) at += normalize(facing) * line * length(at - eye.xyz);
  gl_Position = onScreen(at);
}`;

/** Ku is drawn as a cartoon is: a lit tone and a shaded one with a hard edge between them, and an ink line around. */
export const KU_FRAGMENT = `${FRAGMENT}
uniform float line;
in vec3 at;
in vec3 facing;
flat in int dye;
const vec3 LIT[5] = vec3[5](vec3(0.93, 0.66, 0.52), vec3(0.86, 0.87, 0.90), vec3(0.040, 0.040, 0.050), vec3(0.052, 0.052, 0.064), vec3(0.016, 0.016, 0.02));
const vec3 SHADED[5] = vec3[5](vec3(0.66, 0.34, 0.30), vec3(0.45, 0.49, 0.66), vec3(0.012, 0.012, 0.018), vec3(0.017, 0.017, 0.025), vec3(0.010, 0.010, 0.014));
const vec3 INK[5] = vec3[5](vec3(0.20, 0.070, 0.060), vec3(0.10, 0.11, 0.19), vec3(0.003, 0.003, 0.006), vec3(0.003, 0.003, 0.006), vec3(0.003, 0.003, 0.006));
/** A hard edge, one pixel soft. */
float cut(float value, float at) {
  float width = max(fwidth(value), 0.0001);
  return smoothstep(at - width, at + width, value);
}
void main() {
  vec3 n = normalize(facing);
  vec3 to = normalize(eye.xyz - at);
  // the light as the eye has it: bright enough to read by, whatever the hour
  vec3 day = beam.rgb * 0.30 + mix(shade.rgb, vec3(dot(shade.rgb, vec3(0.33))), 0.45 * NIGHT) * mix(0.75, 3.0, NIGHT);
  if (line > 0.0) {
    result = vec4(tone(INK[dye] * day), 1.0);
    return;
  }
  float key = dot(n, light.xyz) + 0.42 * dot(n, to) + 0.36 * n.y;
  vec3 c = mix(SHADED[dye], LIT[dye], cut(key, 0.42));
  // one clean edge of light, on the side it comes from
  float rim = cut(1.0 - max(dot(n, to), 0.0), 0.72) * cut(dot(n, light.xyz), 0.15);
  c += rim * (LIT[dye] * 0.55 + 0.05);
  // the inside of a sleeve or a hem is out of the light
  if (dye > 1 && dye < 4 && dot(n, to) < -0.1) c = SHADED[dye] * 0.4;
  result = vec4(tone(c * day), 1.0);
}`;

export const PROP_VERTEX = `${VERTEX}
layout(location = 0) in vec3 place;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec3 color;
uniform mat4 stand;
out vec3 at;
out vec3 facing;
out vec3 dye;
void main() {
  at = (stand * vec4(place, 1.0)).xyz;
  facing = mat3(stand) * normal;
  dye = color;
  gl_Position = onScreen(at);
}`;

export const PROP_FRAGMENT = `${FRAGMENT}
${FIGURE}
in vec3 at;
in vec3 facing;
in vec3 dye;
void main() {
  vec3 n = normalize(facing);
  float isLacquered = step(1.5, dye.r);
  vec3 c = dye - vec3(2.0 * isLacquered, 0.0, 0.0);
  vec3 lit = paint(c, n, at, 0.03);
  // lacquer shows the sky in two flat tones, and the light as one clean glint
  vec3 to = normalize(eye.xyz - at);
  vec3 away = reflect(-to, n);
  float edge = 0.05 + 0.5 * pow(1.0 - max(dot(n, to), 0.0), 3.0);
  vec3 seen = mix(low.rgb, high.rgb, smoothstep(0.1, 0.5, away.y)) * smoothstep(-0.12, 0.06, away.y);
  lit += isLacquered * (seen * edge + beam.rgb * smoothstep(0.90, 0.97, dot(away, light.xyz)) * 0.35);
  result = vec4(tone(lit), 1.0);
}`;

export const SKY_FRAGMENT = `${FRAGMENT}
in vec2 screen;
void main() {
  vec3 dir = normalize(vec3(screen.x * aim.z, (screen.y - eye.w) * aim.w, -1.0));
  dir = vec3(dir.x * aim.y - dir.z * aim.x, dir.y, dir.x * aim.x + dir.z * aim.y);
  result = vec4(tone(sky(dir, true)), 1.0);
}`;

export const COPY_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D drawn;
in vec2 screen;
out vec4 result;
void main() {
  vec2 uv = screen * 0.5 + 0.5;
  vec2 px = 0.5 / vec2(textureSize(drawn, 0));
  vec3 c = vec3(0.0);
  for (int i = 0; i < 4; i++) c += texture(drawn, uv + px * (vec2(i & 1, i >> 1) * 2.0 - 1.0)).rgb * 0.25;
  c *= 1.0 - 0.16 * pow(dot(screen, screen) * 0.5, 2.0);
  result = vec4(c, 1.0);
}`;
