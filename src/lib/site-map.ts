/**
 * The site is a map, and this is the only place that says how it lies. The corridors are its ways: the arrows at the
 * sides, the arrow keys, hjkl and swipes all follow them, and every trip slides the way the rooms lie from each other.
 * A new page needs a room and a corridor, nothing else. The dungeon that draws the whole of it (scripts/site-map.ts) is
 * put away for now, as some of the rooms are.
 */
export interface Room {
  name: string;
  path: string;
  /** every address inside the room, for those that hold more than their own */
  within?: RegExp;
  /** a screen of the home page, which holds several side by side and scrolls between them */
  home?: boolean;
  /** put away for now: it opens at its own address, but no arrow, key or swipe leads there */
  closed?: boolean;
  /** its place on the grid of rooms */
  column: number;
  row: number;
  /** its walls on the drawn map, in characters */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export const ROOMS: readonly Room[] = [
  { name: "kaomoji", path: "/kaomoji", within: /^\/kaomoji\//, closed: true, column: 1, row: 0, x: 0, y: 0, width: 14, height: 5 },
  { name: "contacts", path: "/links", within: /^\/(?:contacts|socials)$/, home: true, closed: true, column: 2, row: 0, x: 18, y: 0, width: 15, height: 5 },
  { name: "join", path: "/join", closed: true, column: 3, row: 0, x: 39, y: 1, width: 12, height: 4 },
  { name: "projects", path: "/projects", home: true, closed: true, column: 1, row: 1, x: 1, y: 7, width: 13, height: 5 },
  { name: "kualta", path: "/", home: true, column: 2, row: 1, x: 18, y: 7, width: 15, height: 5 },
  { name: "music", path: "/music", within: /^\/music\//, home: true, column: 3, row: 1, x: 38, y: 6, width: 16, height: 6 },
  { name: "stories", path: "/stories", within: /^\/stories\/[^/]+$/, closed: true, column: 1, row: 2, x: 1, y: 14, width: 12, height: 5 },
  { name: "feed", path: "/feed", home: true, column: 2, row: 2, x: 17, y: 14, width: 17, height: 6 },
  { name: "articles", path: "/posts", within: /^\/posts\//, home: true, closed: true, column: 3, row: 2, x: 38, y: 14, width: 16, height: 6 },
];

interface Corridor {
  joins: readonly [string, string];
  /** from a door to a door, turning at the points between */
  along: readonly (readonly [number, number])[];
}

/** The feed has no end to leave it by. A page that stands alone opens off a screen of the home page, never off another. */
export const CORRIDORS: readonly Corridor[] = [
  { joins: ["kaomoji", "contacts"], along: [[13, 2], [18, 2]] },
  { joins: ["contacts", "join"], along: [[32, 2], [36, 2], [36, 3], [39, 3]] },
  { joins: ["contacts", "kualta"], along: [[30, 4], [30, 7]] },
  { joins: ["projects", "kualta"], along: [[13, 9], [18, 9]] },
  { joins: ["kualta", "music"], along: [[32, 9], [38, 9]] },
  { joins: ["kualta", "feed"], along: [[30, 11], [30, 14]] },
  { joins: ["stories", "feed"], along: [[12, 16], [15, 16], [15, 17], [17, 17]] },
  { joins: ["feed", "articles"], along: [[33, 16], [38, 16]] },
];

export const MAP_WIDTH = Math.max(...ROOMS.map(({ x, width }) => x + width));
export const MAP_HEIGHT = Math.max(...ROOMS.map(({ y, height }) => y + height));

export function roomAt(path: string): Room | undefined {
  const plain = path.replace(/\/$/, "") || "/";
  return ROOMS.find((room) => room.path === plain || room.within?.test(plain));
}

export const WAYS = ["left", "right", "up", "down"] as const;
export type Way = (typeof WAYS)[number];

const STEPS: Record<Way, readonly [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/** The spot one step on from another. */
export function stepFrom({ x, y }: Point, way: Way): Point {
  const [dx, dy] = STEPS[way];
  return { x: x + dx, y: y + dy };
}

/** The room at the end of the corridor that leads this way, if one does. */
export function neighbour(room: Room, way: Way): Room | undefined {
  const { x, y } = stepFrom({ x: room.column, y: room.row }, way);
  const next = ROOMS.find(({ column, row }) => column === x && row === y);
  const joined = CORRIDORS.some(({ joins }) => next && joins.includes(room.name) && joins.includes(next.name));
  return joined ? next : undefined;
}

/** The room a page is a part of, when it isn't the room itself, as an article is of the articles. */
export function roomAround(path: string): Room | undefined {
  const room = roomAt(path);
  // A record and a story play in place.
  if (room?.name === "music" || room?.name === "stories") return;
  return room && path.startsWith(`${room.path}/`) && path.length > room.path.length + 1
    ? room
    : undefined;
}

/** Where a step this way leads from a page: along a corridor, or from a page inside a room back out to the room. */
export function onward(path: string, way: Way): Room | undefined {
  const around = roomAround(path);
  if (around) return way === "left" ? around : undefined;
  const room = roomAt(path);
  const next = room && neighbour(room, way);
  return next?.closed ? undefined : next;
}

/** On phones the same row also holds the feed's return to Home and the article in view. */
export function mobileArrow(path: string, way: Way, article?: Pick<Room, "path" | "name">) {
  const room = roomAt(path);
  const articles = room?.name === "articles" && !roomAround(path);
  if (way === "up" && (!room || articles || room.name === "feed")) return { path: "/", name: "Go back up" };
  if (way === "right" && articles) return room.closed ? undefined : article;
  const next = onward(path, way);
  if (way === "down" && next?.name === "feed") return { path: next.path, name: "Jump to recent activity" };
  return next;
}

/** Which way a page lies from one it touches; a page inside a room is one to its right. */
export function headingBetween(from: string, to: string): Point | undefined {
  const [start, end] = [from, to].map((path) => {
    const room = roomAt(path);
    return room && { x: room.column + (roomAround(path) ? 1 : 0), y: room.row };
  });
  if (!start || !end) return undefined;
  const heading = { x: Math.sign(end.x - start.x), y: Math.sign(end.y - start.y) };
  return heading.x || heading.y ? heading : undefined;
}

/** The addresses a trip passes, the last being where it ends: along the corridors, one straight leg after another. */
export function routeBetween(from: string, to: string): string[] {
  const start = roomAt(from);
  const end = roomAt(to);
  // within one room, or off the map, there is nothing to pass
  if (!start || !end || (start === end && roomAround(from) && roomAround(to))) return [to];
  const cameFrom = new Map<Room, Room | undefined>([[start, undefined]]);
  // rooms added on the way are visited in turn, so the first way found is the shortest
  for (const room of cameFrom.keys())
    for (const way of WAYS) {
      const next = neighbour(room, way);
      if (next && !cameFrom.has(next)) cameFrom.set(next, room);
    }
  const rooms: Room[] = [];
  for (let room: Room | undefined = end; room && room !== start; room = cameFrom.get(room)) rooms.unshift(room);
  const stops = rooms.map(({ path }) => path);
  if (roomAround(from)) stops.unshift(start.path);
  if (roomAround(to)) stops.push(to);
  else stops[Math.max(0, stops.length - 1)] = to;
  return stops;
}

/** The map as rows of characters: `-` and `|` for walls, `.` for floor, `+` for doors and `#` for corridors. */
export function drawMap(): string[][] {
  const map = Array.from({ length: MAP_HEIGHT }, () => Array<string>(MAP_WIDTH).fill(" "));
  for (const { x, y, width, height } of ROOMS)
    for (let row = 0; row < height; row++)
      for (let column = 0; column < width; column++) {
        let tile = ".";
        if (row === 0 || row === height - 1) tile = "-";
        else if (column === 0 || column === width - 1) tile = "|";
        map[y + row][x + column] = tile;
      }
  for (const { along: corridor } of CORRIDORS) {
    for (let turn = 1; turn < corridor.length; turn++) {
      const [x, y] = corridor[turn - 1];
      const [toX, toY] = corridor[turn];
      const steps = Math.max(Math.abs(toX - x), Math.abs(toY - y));
      for (let step = 0; step <= steps; step++)
        map[y + Math.sign(toY - y) * step][x + Math.sign(toX - x) * step] = "#";
    }
    for (const [x, y] of [corridor[0], corridor[corridor.length - 1]]) map[y][x] = "+";
  }
  return map;
}

export function canWalk(map: string[][], { x, y }: Point): boolean {
  return ".+#".includes(map[y]?.[x] || " ");
}

export function centreOf({ x, y, width, height }: Room): Point {
  return { x: x + Math.floor(width / 2), y: y + Math.floor(height / 2) };
}

/** Where `count` things lie on a room's floor: strewn about, but always in the same places. */
export function strew(room: Room, count: number): Point[] {
  const across = room.width - 2;
  const down = room.height - 2;
  const cells = across * down;
  const centre = centreOf(room);
  const points: Point[] = [];
  // steps of a fixed stride visit every cell once when it shares no factor with their number
  let stride = Math.max(1, Math.floor(cells * 0.382));
  while (cells % stride === 0 || gcd(cells, stride) > 1) stride++;
  for (let cell = 2; points.length < Math.min(count, cells - 1); cell = (cell + stride) % cells) {
    const point = { x: room.x + 1 + (cell % across), y: room.y + 1 + Math.floor(cell / across) };
    if (point.x !== centre.x || point.y !== centre.y) points.push(point);
  }
  return points;
}

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

/** The shortest walk between two places, without the first; empty when there is none. */
export function walk(map: string[][], from: Point, to: Point): Point[] {
  const key = ({ x, y }: Point) => y * MAP_WIDTH + x;
  const cameFrom = new Map<number, Point | undefined>([[key(from), undefined]]);
  const queue = [from];
  for (const here of queue) {
    if (here.x === to.x && here.y === to.y) {
      const steps: Point[] = [];
      for (let step: Point | undefined = here; step; step = cameFrom.get(key(step))) steps.unshift(step);
      return steps.slice(1);
    }
    for (const way of ["right", "left", "down", "up"] as const) {
      const next = stepFrom(here, way);
      if (cameFrom.has(key(next)) || !canWalk(map, next)) continue;
      cameFrom.set(key(next), here);
      queue.push(next);
    }
  }
  return [];
}
