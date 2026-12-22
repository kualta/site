import { expect, test } from "bun:test";
import { wheelGesture } from "./wheel-gesture";

/** the first event, by time, taken for a new push */
function renewedAt(sizes: number[], step = 16): number | null {
  const gesture = wheelGesture();
  gesture.begin(sizes[0], 0);
  for (const [index, size] of sizes.entries()) if (index && gesture.renewed(size, index * step)) return index * step;
  return null;
}
const ramp = [2, 6, 14, 30, 55, 80];
const momentum = Array.from({ length: 150 }, (_, index) => Math.max(1, Math.round(80 * 0.96 ** index)));

test("a hard swipe's momentum is never a new push, however long it runs", () => {
  expect(renewedAt([...ramp, ...momentum])).toBeNull();
});

test("the dip as the finger lifts and momentum takes over is not one either", () => {
  expect(renewedAt([...ramp, ...Array(24).fill(40), 3, 1, ...momentum])).toBeNull();
});

test("swiping again over the momentum is", () => {
  expect(renewedAt([...ramp, ...momentum.slice(0, 40), 10, 25, 50])).toBeGreaterThan(600);
});

test("only a real pause between events ends a gesture", () => {
  const gesture = wheelGesture();
  expect([0, 16, 160, 400].map((now) => gesture.rested(now))).toEqual([true, false, false, true]);
});

test("a mouse wheel turned steadily gets through after a second", () => {
  expect(renewedAt(Array(30).fill(100), 100)).toBe(1000);
});
