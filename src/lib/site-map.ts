/**
 * The site is laid out as a map, and moving between two of its pages slides the way the map says. Pressing M draws it
 * (scripts/site-map.ts), as the dungeon the rooms' `x`, `y`, `width` and `height` describe in characters.
 */
export interface Room {
  name: string;
  path: string;
  /** every address inside the room, for those that hold more than their own */
  within?: RegExp;
  /** its place on the grid of pages */
  column: number;
  row: number;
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
  { name: "kaomoji", path: "/kaomoji", within: /^\/kaomoji\//, column: 0, row: 0, x: 2, y: 0, width: 14, height: 5 },
  { name: "contacts", path: "/links", within: /^\/(?:contacts|socials)$/, column: 1, row: 0, x: 26, y: 0, width: 15, height: 5 },
  { name: "join", path: "/join", column: 2, row: 0, x: 51, y: 1, width: 12, height: 4 },
  { name: "projects", path: "/projects", column: 0, row: 1, x: 0, y: 7, width: 18, height: 5 },
  { name: "kualta", path: "/", column: 1, row: 1, x: 25, y: 7, width: 17, height: 5 },
  { name: "music", path: "/music", within: /^\/music\//, column: 2, row: 1, x: 49, y: 6, width: 17, height: 6 },
  { name: "code", path: "/code", column: 0, row: 2, x: 3, y: 14, width: 13, height: 5 },
  { name: "feed", path: "/feed", column: 1, row: 2, x: 24, y: 14, width: 19, height: 6 },
  { name: "articles", path: "/posts", within: /^\/posts\//, column: 2, row: 2, x: 49, y: 14, width: 17, height: 6 },
  { name: "gallery", path: "/gallery", column: 0, row: 3, x: 1, y: 21, width: 15, height: 5 },
  { name: "stories", path: "/stories", column: 1, row: 3, x: 27, y: 22, width: 13, height: 5 },
  { name: "videos", path: "/videos", within: /^\/videos\//, column: 2, row: 3, x: 50, y: 22, width: 14, height: 5 },
];

/** Each runs from a door to a door, turning at the points between. */
const CORRIDORS: readonly (readonly [number, number][])[] = [
  [[15, 2], [26, 2]],
  [[40, 2], [45, 2], [45, 3], [51, 3]],
  [[36, 4], [36, 7]],
  [[17, 9], [25, 9]],
  [[41, 9], [49, 9]],
  [[36, 11], [36, 14]],
  [[15, 16], [20, 16], [20, 17], [24, 17]],
  [[42, 16], [49, 16]],
  [[38, 19], [38, 22]],
  [[15, 23], [21, 23], [21, 24], [27, 24]],
  [[39, 24], [50, 24]],
];

export const MAP_WIDTH = Math.max(...ROOMS.map(({ x, width }) => x + width));
export const MAP_HEIGHT = Math.max(...ROOMS.map(({ y, height }) => y + height));

const ARTICLE = /^\/posts\/(?!tags\/)[^/]+$/;

export function roomAt(path: string): Room | undefined {
  const plain = path.replace(/\/$/, "") || "/";
  return ROOMS.find((room) => room.path === plain || room.within?.test(plain));
}

export type Way = "left" | "right" | "up" | "down";

const STEPS: Record<Way, readonly [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/** The spot one step on from another. */
export function stepFrom({ x, y }: Point, way: Way): Point {
  const [dx, dy] = STEPS[way];
  return { x: x + dx, y: y + dy };
}

export function neighbour(room: Room, way: Way): Room | undefined {
  const { x, y } = stepFrom({ x: room.column, y: room.row }, way);
  return ROOMS.find(({ column, row }) => column === x && row === y);
}

/** The way the view moves in going from one page to another, along the longer side of the trip. */
export function wayBetween(from: string, to: string): Way | undefined {
  const [start, end] = [from, to].map((path) => {
    const room = roomAt(path);
    // an article is read one step to the right of the list it is on
    return room && { column: room.column + (ARTICLE.test(path.replace(/\/$/, "")) ? 1 : 0), row: room.row };
  });
  if (!start || !end) return undefined;
  const across = end.column - start.column;
  const down = end.row - start.row;
  if (!across && !down) return undefined;
  if (Math.abs(across) >= Math.abs(down)) return across > 0 ? "right" : "left";
  return down > 0 ? "down" : "up";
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
  for (const corridor of CORRIDORS) {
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
