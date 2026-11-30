import { expect, test } from "bun:test";
import { bucketStarts, periodStart, readSiteQuery, readSiteView, writeSiteView } from "./dashboard";

test("the address keeps the view, and leaves out the defaults", () => {
  expect(readSiteView("")).toEqual({ days: 30, traffic: "people", filter: null, visitor: null });
  const view = readSiteView("?days=7&traffic=bots&video=3kabc&visitor=visitor-0001");
  expect(view).toEqual({
    days: 7,
    traffic: "bots",
    filter: { kind: "video", value: "3kabc" },
    visitor: "visitor-0001",
  });
  expect(readSiteView(writeSiteView(view))).toEqual(view);
  expect(writeSiteView(readSiteView("?days=30&traffic=people"))).toBe("");
  expect(readSiteView("?days=12&traffic=robots&visitor=<x>")).toEqual(readSiteView(""));
});

test("the API's query is checked like the address", () => {
  expect(readSiteQuery(new URLSearchParams("days=1&offset=60&page=/videos&before=17000:visitor-0001"))).toEqual({
    days: 1,
    traffic: "people",
    filter: { kind: "page", value: "/videos" },
    offset: 60,
    before: "17000:visitor-0001",
  });
  expect(readSiteQuery(new URLSearchParams("offset=9999"))).toBeNull();
  expect(readSiteQuery(new URLSearchParams("before=x"))?.before).toBeNull();
});

test("a period starts at the viewer's midnight", () => {
  // 2026-11-30 10:00 UTC is 11:00 in Berlin (UTC+1)
  const now = Date.UTC(2026, 10, 30, 10);
  expect(new Date(periodStart(now, 1, 60)).toISOString()).toBe("2026-11-29T23:00:00.000Z");
  expect(new Date(periodStart(now, 7, 60)).toISOString()).toBe("2026-11-23T23:00:00.000Z");
  // 2026-11-30 02:00 UTC is still the 29th in New York (UTC−5)
  const early = Date.UTC(2026, 10, 30, 2);
  expect(new Date(periodStart(early, 1, -300)).toISOString()).toBe("2026-11-29T05:00:00.000Z");
});

test("a day is drawn by the hour and a longer period by the day, the current one last", () => {
  const now = Date.UTC(2026, 10, 30, 10, 30);
  const hours = bucketStarts(periodStart(now, 1, 60), now, 1, 60);
  expect(hours).toHaveLength(12);
  expect(new Date(hours[0]).toISOString()).toBe("2026-11-29T23:00:00.000Z");
  expect(new Date(hours.at(-1)!).toISOString()).toBe("2026-11-30T10:00:00.000Z");
  // India is five and a half hours ahead: its hours start on the half hour, 16:00 there being 10:30 UTC
  expect(new Date(bucketStarts(periodStart(now, 1, 330), now, 1, 330).at(-1)!).toISOString()).toBe(
    "2026-11-30T10:30:00.000Z",
  );
  const days = bucketStarts(periodStart(now, 7, 60), now, 7, 60);
  expect(days.map((at) => new Date(at).toISOString().slice(5, 13))).toEqual([
    "11-23T23",
    "11-24T23",
    "11-25T23",
    "11-26T23",
    "11-27T23",
    "11-28T23",
    "11-29T23",
  ]);
});
