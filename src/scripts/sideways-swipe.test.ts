import { expect, test } from "bun:test";
import { sidewaysSwipe } from "./sideways-swipe";

function steps(deltas: number[], interval = 16): number[] {
  const swipe = sidewaysSwipe();
  return deltas.map((delta, index) => swipe.step(delta, index * interval)).filter(Boolean);
}
const drag = [2, 6, 14, 30, 40, 40, 38, 40, 42, 40, 38, 40, 41, 40, 39, 40, 40, 40, 41, 40, 38, 40, 41, 40, 40, 40, 30];
const momentum = Array.from({ length: 150 }, (_, index) => Math.max(1, Math.round(80 * 0.96 ** index)));

test("a long swipe steps once, though it dips before its momentum takes over", () => {
  expect(steps([...drag, 3, 1, ...momentum])).toEqual([1]);
});

test("events that arrive merged into bigger ones are the same swipe", () => {
  expect(steps([...drag, ...momentum.map((size, index) => (index % 7 ? size : size * 3))])).toEqual([1]);
});

test("a finger that wavers back a little has not swiped back", () => {
  expect(steps([...drag, -2, -3, 30, 40, 40])).toEqual([1]);
});

test("a stretch that is not sideways does not end the swipe", () => {
  expect(steps([...drag, ...Array(20).fill(0), 30, 40])).toEqual([1]);
});

test("swiping back steps back at once", () => {
  expect(steps([...drag, -10, -20, -30])).toEqual([1, -1]);
});

test("swiping again before the momentum has run out steps again", () => {
  const flick = [2, 8, 20, 45, 60, 50];
  expect(steps([...flick, ...momentum.slice(0, 35), ...flick, ...momentum])).toEqual([1, 1]);
  expect(steps([...flick, ...momentum.slice(0, 90), 1, 4, 9, 14, 15, 12, 8, ...Array(20).fill(2)])).toEqual([1, 1]);
});

test("a swipe after a rest steps again", () => {
  const swipe = sidewaysSwipe();
  expect([0, 16, 100, 400].map((now) => swipe.step(30, now))).toEqual([1, 0, 0, 1]);
});
