import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyIndexed } from "./music-index.mjs";

const published = {
  slug: "song",
  uri: "at://did:plc:artist/fm.plyr.track/abc",
  cid: "cid2",
  artwork: Buffer.from("cover"),
};
const image = "https://media.plyr.fm/images/cover";

function fixture({ statuses = ["indexed"], covers = ["cover"], override = null } = {}) {
  const logs = [];
  const next = (values) => (values.length > 1 ? values.shift() : values[0]);
  const fetcher = async (url) => {
    if (url === image) return new Response(next(covers));
    const { pathname, searchParams } = new URL(url);
    assert.equal(searchParams.get("uri"), published.uri);
    if (pathname.endsWith(".awaitRecord")) {
      assert.equal(searchParams.get("cid"), published.cid);
      return Response.json({ status: next(statuses), reason: "bad audio" });
    }
    if (pathname.endsWith(".getTrack"))
      return Response.json({ media: { artwork: { url: image } }, moderation: { override } });
    throw new Error(`Unexpected URL: ${url}`);
  };
  return { logs, options: { fetcher, log: (line) => logs.push(line), attempts: 3, async wait() {} } };
}

test("waits for the published version and its cover to reach the index", async () => {
  const f = fixture({ statuses: ["pending", "indexed"], covers: ["old cover", "cover"] });
  await verifyIndexed([published], f.options);
  assert.deepEqual(f.logs, ["Verified on plyr.fm song"]);
});
test("a track hidden by moderators still verifies, and the log says so", async () => {
  const f = fixture({ override: "exclude" });
  await verifyIndexed([published], f.options);
  assert.match(f.logs[0], /hidden from discovery/);
});
test("rejected, unindexed and wrongly covered tracks fail", async () => {
  await assert.rejects(
    verifyIndexed([published], fixture({ statuses: ["rejected"] }).options),
    /rejected song: bad audio/,
  );
  await assert.rejects(verifyIndexed([published], fixture({ statuses: ["pending"] }).options), /not indexed/);
  await assert.rejects(verifyIndexed([published], fixture({ covers: ["old cover"] }).options), /artwork differs/);
  await assert.rejects(
    verifyIndexed([published], { ...fixture().options, fetcher: async () => new Response("", { status: 404 }) }),
    /awaitRecord: HTTP 404/,
  );
});
