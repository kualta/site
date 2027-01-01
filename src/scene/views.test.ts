import { expect, test } from "bun:test";
import { ROOMS } from "@/lib/site-map";
import { hushOf, SPOTS, viewOf } from "./views";

const DESKTOP = 0.5;
const PHONE = 0.16;

test("every room looks out from a place of its own", () => {
  const places = ROOMS.map(({ path }) => JSON.stringify([viewOf(path, DESKTOP).eye, viewOf(path, DESKTOP).level]));
  expect(new Set(places).size).toBe(ROOMS.length);
});

test("only a dead end finds the throne", () => {
  expect(viewOf("/404", DESKTOP).act).toBe("throne");
  expect(viewOf("/newsletter/thanks", DESKTOP).act).toBe("lounge");
  expect(viewOf("/join", DESKTOP).act).toBe("courier");
});

test("she is beside what is being read, and in the middle on a phone", () => {
  const ahead = (wide: number) => {
    const { eye, turn, spot } = viewOf("/projects", wide);
    const [x, z] = [spot.at[0] - eye[0], spot.at[1] - eye[2]];
    return (x * Math.cos(turn) + z * Math.sin(turn)) / ((x * Math.sin(turn) - z * Math.cos(turn)) * wide);
  };
  expect(ahead(DESKTOP)).toBeCloseTo(0.68);
  expect(ahead(PHONE)).toBeCloseTo(0);
});

test("no picture holds two of her places", () => {
  const places = Object.values(SPOTS).map(({ at: [x] }) => x);
  for (const wide of [PHONE, DESKTOP, 0.75])
    for (const { path } of ROOMS) {
      const { eye, spot } = viewOf(path, wide);
      const half = (eye[2] - spot.at[1]) * wide;
      for (const x of places) if (x !== spot.at[0]) expect(Math.abs(x - eye[0])).toBeGreaterThan(half);
    }
});

test("the scenery steps back behind reading", () => {
  expect(hushOf("/")).toBe("none");
  expect(hushOf("/posts")).toBe("none");
  expect(hushOf("/404")).toBe("none");
  expect(hushOf("/music/papercut")).toBe("none");
  expect(hushOf("/posts/fair-play")).toBe("deep");
  expect(hushOf("/kaomoji")).toBe("deep");
});
