import { expect, test } from "bun:test";
import notes from "@/data/notes.json";
import tracks from "@/data/music.json";
import { keyAt, type Notes, readNotes } from "./piano";

const songs = Object.entries(notes as Record<string, Notes>);

test("she can play every record on the shelf", () => {
  const shelf = tracks.filter((track) => !("unlisted" in track)).map(({ slug }) => slug);
  expect(songs.map(([slug]) => slug).sort()).toEqual(shelf.sort());
});

test("a score ends where its recording does", () => {
  for (const [slug, { left, right }] of songs) {
    const end = Math.max(...[left, right].map((part) => part.reduce((sum, [since]) => sum + since, 0))) / 1000;
    const { duration = 0 } = tracks.find((track) => track.slug === slug) ?? {};
    expect(duration - end).toBeGreaterThan(0);
    expect(duration - end).toBeLessThan(8);
  }
});

test("low keys are to her left, a white key apart", () => {
  expect(keyAt(21)).toBeCloseTo(-keyAt(108));
  expect(keyAt(60)).toBeGreaterThan(keyAt(62));
  expect(keyAt(60) - keyAt(61)).toBeCloseTo(keyAt(61) - keyAt(62));
});

test("a hand is over its keys and pressing when they sound", () => {
  for (const [, song] of songs) {
    const score = readNotes(song);
    for (const [side, part] of [
      ["Left", song.left],
      ["Right", song.right],
    ] as const) {
      let clock = 0;
      for (const [since, , ...keys] of part) {
        clock += since / 1000;
        const { palm, high, rest } = score.touch(side, clock + 0.03);
        const places = keys.map(keyAt);
        const middle = (Math.min(...places) + Math.max(...places)) / 2;
        expect(Math.abs(palm - middle)).toBeLessThan(0.08);
        expect(high).toBeLessThan(0.02);
        expect(rest).toBeLessThan(0.05);
      }
    }
  }
});

test("her hands never jump", () => {
  for (const [, song] of songs) {
    const score = readNotes(song);
    for (const side of ["Left", "Right"] as const) {
      let last = score.touch(side, 0);
      for (let at = 1 / 120; at < 60; at += 1 / 120) {
        const now = score.touch(side, at);
        expect(Math.abs(now.palm - last.palm)).toBeLessThan(0.07);
        expect(Math.abs(now.high - last.high)).toBeLessThan(0.035);
        last = now;
      }
    }
  }
});
