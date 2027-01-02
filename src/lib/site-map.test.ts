import { describe, expect, test } from "bun:test";
import { columnPath, FEED_COLUMNS } from "./activity/articles";
import { canWalk, centreOf, CORRIDORS, drawMap, headingBetween, MAP_WIDTH, mobileArrow, neighbour, onward, ROOMS, roomAround, roomAt, routeBetween, strew, walk, WAYS } from "./site-map";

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
    expect(neighbour(named("kaomoji"), "down")).toBeUndefined();
    expect(neighbour(named("feed"), "down")).toBeUndefined();
  });

  test("a page that stands alone opens off the home page", () => {
    for (const room of ROOMS.filter(({ home }) => !home))
      for (const way of WAYS) expect(neighbour(room, way)?.home ?? true).toBe(true);
  });

  test("the feed's columns stand in the order the map has them", () => {
    expect(FEED_COLUMNS.map((column) => roomAt(columnPath(column))!.column)).toEqual([2, 3]);
  });
});

test("a page inside a room leads back out to it, and only there", () => {
  expect(onward("/posts/fair-play", "left")?.path).toBe("/posts");
  expect(onward("/posts/fair-play", "right")).toBeUndefined();
  expect(onward("/music/faux", "left")?.path).toBe("/");
  expect(onward("/stories/abc", "right")?.path).toBe("/feed");
  expect(onward("/stories/abc", "left")).toBeUndefined();
});

test("phone controls follow the map and keep the feed's shortcuts", () => {
  const article = { path: "/posts/fair-play", name: "Fair Play" };
  for (const room of ROOMS) {
    for (const way of WAYS) {
      if (room.path === "/posts" && way === "up") continue;
      expect(mobileArrow(room.path, way, article)?.path).toBe(onward(room.path, way)?.path);
    }
  }
  expect(mobileArrow("/posts", "up")?.path).toBe("/");
  expect(mobileArrow(article.path, "right", article)).toBeUndefined();
  expect(mobileArrow(article.path, "left")?.path).toBe("/posts");
  expect(mobileArrow("/gallery", "up")?.path).toBe("/");
});

test("nothing leads to a room that is put away, and the way out of one stays", () => {
  const open = ROOMS.filter(({ closed }) => !closed);
  expect(open.map(({ path }) => path)).toEqual(["/", "/music", "/feed"]);
  for (const room of ROOMS)
    for (const way of WAYS) expect(onward(room.path, way)?.closed ?? false).toBe(false);
  expect(WAYS.flatMap((way) => onward("/", way)?.path ?? [])).toEqual(["/music", "/feed"]);
  expect(onward("/projects", "right")?.path).toBe("/");
  expect(onward("/links", "down")?.path).toBe("/");
  expect(onward("/posts", "left")?.path).toBe("/feed");
});

test("a page lies up, down, left or right of the one it touches", () => {
  expect(headingBetween("/links", "/kaomoji")).toEqual({ x: -1, y: 0 });
  expect(headingBetween("/", "/links")).toEqual({ x: 0, y: -1 });
  expect(headingBetween("/posts", "/posts/fair-play")).toEqual({ x: 1, y: 0 });
  expect(headingBetween("/kaomoji/categories", "/kaomoji")).toEqual({ x: -1, y: 0 });
  expect(headingBetween("/music", "/music/faux")).toBeUndefined();
  expect(headingBetween("/", "/gallery")).toBeUndefined();
  expect(roomAround("/kaomoji/categories")?.name).toBe("kaomoji");
  expect(roomAround("/kaomoji")).toBeUndefined();
});

describe("a trip finds its way", () => {
  test("through the rooms between", () => {
    expect(routeBetween("/feed", "/kaomoji")).toEqual(["/", "/links", "/kaomoji"]);
    expect(routeBetween("/stories", "/music/faux")).toEqual(["/feed", "/", "/music/faux"]);
    expect(routeBetween("/feed", "/stories/abc")).toEqual(["/stories/abc"]);
    expect(routeBetween("/stories/abc", "/feed")).toEqual(["/feed"]);
    expect(routeBetween("/posts/fair-play", "/")).toEqual(["/posts", "/feed", "/"]);
    expect(routeBetween("/kaomoji/categories", "/links")).toEqual(["/kaomoji", "/links"]);
    expect(routeBetween("/feed", "/posts/fair-play")).toEqual(["/posts", "/posts/fair-play"]);
  });

  test("straight to what is next to it, in the same room or off the map", () => {
    expect(routeBetween("/links", "/join")).toEqual(["/join"]);
    expect(routeBetween("/music", "/music/faux")).toEqual(["/music/faux"]);
    expect(routeBetween("/posts/a", "/posts/b")).toEqual(["/posts/b"]);
    expect(routeBetween("/", "/gallery")).toEqual(["/gallery"]);
  });

  test("never turns two ways at once", () => {
    for (const from of ROOMS)
      for (const to of ROOMS) {
        let at = from.path;
        if (from === to) continue;
        for (const stop of routeBetween(from.path, to.path)) {
          const heading = headingBetween(at, stop);
          expect(Math.abs(heading?.x ?? 0) + Math.abs(heading?.y ?? 0)).toBe(1);
          at = stop;
        }
        expect(at).toBe(to.path);
      }
  });
});
