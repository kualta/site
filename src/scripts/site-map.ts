import { navigate } from "astro:transitions/client";
import articles from "virtual:articles";
import musicData from "@/data/music.json";
import { canWalk, centreOf, drawMap, MAP_HEIGHT, MAP_WIDTH, type Point, type Room, ROOMS, roomAt, stepFrom, strew, walk } from "@/lib/site-map";
import { wayOf } from "./keys";

/** Something lying in a room that leads somewhere of its own. */
interface Thing extends Point {
  glyph: string;
  path: string;
  /** what stepping on it says */
  sight: string;
}

/** how long the walk to a place that was clicked takes at most, and each step of a short one */
const WALK_MS = 450;
const STEP_MS = 28;

const map = drawMap();

function strewIn(name: string, things: Omit<Thing, "x" | "y">[]): Thing[] {
  const room = ROOMS.find((one) => one.name === name);
  if (!room) return [];
  return strew(room, things.length).map((point, index) => ({ ...things[index], ...point }));
}

const things = [
  ...strewIn(
    "articles",
    articles.map(({ slug, title }) => ({ glyph: "?", path: `/posts/${slug}`, sight: `a scroll titled “${title}”` })),
  ),
  ...strewIn(
    "music",
    musicData.map(({ slug, title }) => ({ glyph: "♪", path: `/music/${slug}`, sight: `a record of “${title}”` })),
  ),
];

function roomAround({ x, y }: Point): Room | undefined {
  return ROOMS.find((room) => x >= room.x && x < room.x + room.width && y >= room.y && y < room.y + room.height);
}

const thingAt = ({ x, y }: Point) => things.find((thing) => thing.x === x && thing.y === y);

function put(element: HTMLElement, { x, y }: Point): void {
  element.style.setProperty("--x", String(x));
  element.style.setProperty("--y", String(y));
}

function link(className: string, path: string, name: string, at: Point): HTMLAnchorElement {
  const anchor = document.createElement("a");
  anchor.className = className;
  anchor.href = path;
  anchor.setAttribute("aria-label", name);
  put(anchor, at);
  return anchor;
}

/** The room as it is drawn, with its name set into the wall above. */
function drawRoom(room: Room): HTMLAnchorElement {
  const anchor = link("site-map-room", room.path, room.name, room);
  const lines = map.slice(room.y, room.y + room.height).map((row) => row.slice(room.x, room.x + room.width).join(""));
  const name = document.createElement("span");
  name.className = "site-map-name";
  name.textContent = ` ${room.name} `;
  anchor.append(lines[0].slice(0, 1), name, `${lines[0].slice(room.name.length + 3)}\n${lines.slice(1).join("\n")}`);
  return anchor;
}

/** The corridors alone, since the rooms draw themselves. */
function drawCorridors(): HTMLElement {
  const corridors = document.createElement("pre");
  corridors.className = "site-map-corridors";
  corridors.setAttribute("aria-hidden", "true");
  corridors.textContent = map.map((row) => row.map((tile) => (tile === "#" ? tile : " ")).join("")).join("\n");
  return corridors;
}

export function openMap(): void {
  const dialog = document.createElement("dialog");
  dialog.className = "site-map";
  dialog.setAttribute("aria-label", "Map of the site");

  const message = document.createElement("p");
  message.className = "site-map-message";
  message.setAttribute("role", "status");
  const board = document.createElement("div");
  board.className = "site-map-board";
  board.style.setProperty("--columns", String(MAP_WIDTH));
  board.style.setProperty("--rows", String(MAP_HEIGHT));
  const keys = document.createElement("p");
  keys.className = "site-map-keys";
  keys.textContent = "arrows walk · enter goes there · m folds the map";

  const rooms = new Map(ROOMS.map((room) => [room, drawRoom(room)]));
  const lying = things.map((thing) => {
    const anchor = link("site-map-thing", thing.path, thing.sight, thing);
    anchor.textContent = thing.glyph;
    return anchor;
  });
  const you = document.createElement("span");
  you.className = "site-map-you";
  you.setAttribute("aria-hidden", "true");
  you.textContent = "@";
  board.append(drawCorridors(), ...rooms.values(), ...lying, you);
  dialog.append(message, board, keys);

  const here = location.pathname.replace(/\/$/, "") || "/";
  const start = roomAt(here) ?? ROOMS[0];
  let at: Point = things.find(({ path }) => path === here) ?? centreOf(start);
  let walking = false;

  function describe({ x, y }: Point, standing: boolean): string {
    const thing = thingAt({ x, y });
    if (thing) return `${standing ? "you stand on" : "you see"} ${thing.sight}`;
    const room = roomAround({ x, y });
    if (!room) return "a dark corridor";
    return standing ? `you are in ${room.name}` : `you see ${room.name}`;
  }

  function stand(point: Point): void {
    at = point;
    put(you, point);
    const around = roomAround(point);
    for (const [room, anchor] of rooms) anchor.toggleAttribute("data-here", room === around);
    message.textContent = describe(point, true);
  }

  function travel(path: string): void {
    dialog.close();
    if (path === here) return;
    // the front page scrolls to what it holds itself
    const event = new CustomEvent("map:travel", { detail: { path }, cancelable: true });
    if (document.dispatchEvent(event)) void navigate(path);
  }

  async function walkTo(target: Point, path: string): Promise<void> {
    if (walking) return;
    walking = true;
    const steps = matchMedia("(prefers-reduced-motion: reduce)").matches ? [] : walk(map, at, target);
    const began = performance.now();
    const pace = Math.min(STEP_MS, WALK_MS / Math.max(1, steps.length));
    while (dialog.open) {
      const step = Math.min(steps.length, Math.floor((performance.now() - began) / pace));
      if (step) stand(steps[step - 1]);
      if (step === steps.length) break;
      await new Promise(requestAnimationFrame);
    }
    walking = false;
    if (dialog.open) travel(path);
  }

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) return dialog.close();
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element && event.target.closest("a");
    if (!anchor) return;
    event.preventDefault();
    const thing = things[lying.indexOf(anchor)];
    const room = [...rooms].find(([, one]) => one === anchor)?.[0];
    if (thing) void walkTo(thing, thing.path);
    else if (room) void walkTo(centreOf(room), room.path);
  });

  dialog.addEventListener("pointerover", (event) => {
    const anchor = event.target instanceof Element && event.target.closest("a");
    const thing = anchor && things[lying.indexOf(anchor)];
    const room = anchor && [...rooms].find(([, one]) => one === anchor)?.[0];
    if (walking) return;
    message.textContent = thing || room ? describe(thing || centreOf(room as Room), false) : describe(at, true);
  });

  dialog.addEventListener("keydown", (event) => {
    // the page under the map has uses of its own for these keys
    event.stopPropagation();
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key.toLowerCase() === "m") {
      event.preventDefault();
      dialog.close();
      return;
    }
    if (event.key === "Enter" && !(event.target instanceof HTMLAnchorElement)) {
      const path = thingAt(at)?.path ?? roomAround(at)?.path;
      if (path) travel(path);
      return;
    }
    const way = wayOf(event);
    if (!way) return;
    event.preventDefault();
    const next = stepFrom(at, way);
    if (!walking && canWalk(map, next)) stand(next);
  });

  dialog.addEventListener("close", () => dialog.remove());
  document.addEventListener("astro:before-swap", () => dialog.remove(), { once: true });

  stand(at);
  document.body.append(dialog);
  // the keys walk from the start, and Tab goes from room to room
  dialog.tabIndex = -1;
  dialog.showModal();
  dialog.focus();
}
