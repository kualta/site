import { expect, test } from "bun:test";
import { ROOMS } from "@/lib/site-map";
import { hushOf, viewOf } from "./views";

const DESKTOP = 0.5;
const PHONE = 0.16;

test("every room looks out from a place of its own", () => {
  const places = ROOMS.map(({ path }) => JSON.stringify([viewOf(path, DESKTOP).eye, viewOf(path, DESKTOP).level]));
  expect(new Set(places).size).toBe(ROOMS.length);
});

test("only a dead end finds the throne", () => {
  expect(viewOf("/404", DESKTOP).act).toBe("throne");
  expect(viewOf("/newsletter/thanks", DESKTOP).act).toBe("idle");
  expect(viewOf("/join", DESKTOP).act).toBe("courier");
});

test("Ku stands beside what is being read, and in the middle on a phone", () => {
  const ahead = (wide: number) => {
    const { eye, turn, spot } = viewOf("/projects", wide);
    const [x, z] = [spot[0] - eye[0], spot[1] - eye[2]];
    return (x * Math.cos(turn) + z * Math.sin(turn)) / ((x * Math.sin(turn) - z * Math.cos(turn)) * wide);
  };
  expect(ahead(DESKTOP)).toBeCloseTo(0.72);
  expect(ahead(PHONE)).toBeCloseTo(0);
});

test("the scenery steps back behind reading", () => {
  expect(hushOf("/")).toBe("none");
  expect(hushOf("/posts")).toBe("none");
  expect(hushOf("/404")).toBe("none");
  expect(hushOf("/music/papercut")).toBe("light");
  expect(hushOf("/posts/fair-play")).toBe("deep");
  expect(hushOf("/kaomoji")).toBe("deep");
});
