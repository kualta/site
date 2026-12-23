import { describe, expect, test } from "bun:test";
import { columnPath, FEED_COLUMNS } from "./activity/articles";
import { canWalk, centreOf, CORRIDORS, drawMap, headingBetween, MAP_WIDTH, neighbour, onward, ROOMS, roomAround, roomAt, strew, walk, WAYS } from "./site-map";

describe("the site's map", () => {
  const map = drawMap();

  test("every room can be walked to from the front page", () => {
    const start = centreOf(roomAt("/")!);
    for (const room of ROOMS.filter(({ path }) => path !== "/"))
      expect([room.name, walk(map, start, centreOf(room)).length > 0]).toEqual([room.name, true]);
  });

  test("rooms keep apart, with their names clear of the doors", () => {
    for (const room of ROOMS) {
      const top = map[room.y].slice(room.x + 1, room.x + 4 + room.name.length).join("");
      expect([room.name, top]).toEqual([room.name, "-".repeat(room.name.length + 3)]);
      for (const other of ROOMS.filter((one) => one !== room))
        expect(
          room.x + room.width < other.x ||
            other.x + other.width < room.x ||
            room.y + room.height < other.y ||
            other.y + other.height < room.y,
        ).toBe(true);
    }
    expect(map.every((row) => row.length === MAP_WIDTH)).toBe(true);
  });

  test("things lie on the floor, each on a spot of its own", () => {
    for (const room of ROOMS) {
      const points = strew(room, 11);
      expect(new Set(points.map(({ x, y }) => `${x},${y}`)).size).toBe(11);
      expect(points.every((point) => canWalk(map, point))).toBe(true);
    }
  });

  test("a room holds the pages under it", () => {
    expect(roomAt("/posts/fair-play/")?.name).toBe("articles");
    expect(roomAt("/contacts")?.name).toBe("contacts");
    expect(roomAt("/publish")).toBeUndefined();
  });
});

describe("the ways between rooms", () => {
  const named = (name: string) => ROOMS.find((room) => room.name === name)!;

  test("every corridor is a way, from both of its ends", () => {
    for (const { joins } of CORRIDORS) {
      const [one, other] = joins.map(named);
      expect(WAYS.some((way) => neighbour(one, way) === other)).toBe(true);
      expect(WAYS.some((way) => neighbour(other, way) === one)).toBe(true);
    }
  });

  test("rooms side by side with a wall between them don't lead to each other", () => {
    expect(neighbour(named("gallery"), "up")).toBeUndefined();
    expect(neighbour(named("stories"), "up")).toBe(named("feed"));
  });

  test("the feed's columns stand in the order the map has them", () => {
    expect(FEED_COLUMNS.map((column) => roomAt(columnPath(column))!.column)).toEqual([0, 1, 2]);
  });
});

test("a page inside a room leads back out to it, and only there", () => {
  expect(onward("/posts/fair-play", "left")?.path).toBe("/posts");
  expect(onward("/posts/fair-play", "right")).toBeUndefined();
  expect(onward("/links", "left")?.path).toBe("/kaomoji");
  expect(onward("/music/faux", "left")?.path).toBe("/");
});

test("a trip heads where the other room lies", () => {
  expect(headingBetween("/feed", "/kaomoji")).toEqual({ x: -1, y: -1 });
  expect(headingBetween("/links", "/kaomoji")).toEqual({ x: -1, y: 0 });
  expect(headingBetween("/stories", "/feed")).toEqual({ x: 0, y: -1 });
  expect(headingBetween("/posts", "/posts/fair-play")).toEqual({ x: 1, y: 0 });
  expect(headingBetween("/videos/abc", "/videos")).toEqual({ x: -1, y: 0 });
  expect(headingBetween("/music", "/music/faux")).toBeUndefined();
  expect(headingBetween("/", "/publish")).toBeUndefined();
  expect(roomAround("/kaomoji/categories")?.name).toBe("kaomoji");
  expect(roomAround("/kaomoji")).toBeUndefined();
});
