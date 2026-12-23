import { describe, expect, test } from "bun:test";
import { canWalk, centreOf, drawMap, MAP_WIDTH, neighbour, ROOMS, roomAt, strew, walk, wayBetween } from "./site-map";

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

test("rooms know what lies beside them", () => {
  const stories = roomAt("/stories")!;
  expect([neighbour(stories, "left")?.path, neighbour(stories, "right")?.path]).toEqual(["/gallery", "/videos"]);
  expect([neighbour(stories, "up")?.path, neighbour(stories, "down")]).toEqual(["/feed", undefined]);
});

test("pages slide the way they lie", () => {
  expect(wayBetween("/posts", "/posts/fair-play")).toBe("right");
  expect(wayBetween("/posts/fair-play", "/")).toBe("left");
  expect(wayBetween("/", "/gallery")).toBe("down");
  expect(wayBetween("/stories", "/feed")).toBe("up");
  expect(wayBetween("/posts/fair-play", "/posts/dream-letter")).toBeUndefined();
  expect(wayBetween("/", "/publish")).toBeUndefined();
});
