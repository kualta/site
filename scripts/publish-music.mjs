import { readFile } from "node:fs/promises";
import { AtpAgent } from "@atproto/api";
import { prepareMusic, verifyMusicAssets, publishMusic } from "./lib/music-publish.mjs";
import { verifyIndexed } from "./lib/music-index.mjs";
import { prepareCompanions, publishCompanions, sniffedScoreType } from "./lib/music-companion.mjs";

const args = process.argv.slice(2);
if (args.some((arg) => !["--dry-run", "--verify"].includes(arg))) throw new Error("Use --dry-run or --verify");
const config = JSON.parse(await readFile("atproto.config.json", "utf8"));
const tracks = JSON.parse(await readFile("src/data/music.json", "utf8"));
const items = await prepareMusic(tracks, config.url);
const companions = await prepareCompanions(tracks, config.did);
if (args.includes("--dry-run")) {
  for (const item of items)
    console.log(
      `${item.slug}: ${item.record.audioBlob.size} audio bytes, ${item.record.imageBlob.size} cover bytes -> ${item.record.$type}`,
    );
  for (const { slug, uri, record } of companions)
    console.log(
      `${slug}: ${[
        record.lyrics && `${Buffer.byteLength(record.lyrics.text)} ${record.lyrics.format} lyrics bytes`,
        record.score &&
          `${record.score.size} score bytes (${record.score.mimeType}, stored as ${sniffedScoreType(
            record.score.mimeType,
          )})`,
      ]
        .filter(Boolean)
        .join(", ")} -> ${uri}`,
    );
} else {
  const verifyOnly = args.includes("--verify");
  if (!verifyOnly && !process.env.ATP_APP_PASSWORD) throw new Error("Set ATP_APP_PASSWORD to publish music");
  await verifyMusicAssets(items);
  const response = await fetch(`https://plc.directory/${config.did}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`DID resolution failed: ${response.status}`);
  const identity = await response.json();
  const pds = identity.service?.find((service) => service.type === "AtprotoPersonalDataServer")?.serviceEndpoint;
  if (!pds || new URL(pds).protocol !== "https:") throw new Error("Identity has no HTTPS PDS");
  const agent = new AtpAgent({ service: pds });
  if (!verifyOnly) await agent.login({ identifier: config.did, password: process.env.ATP_APP_PASSWORD });
  const published = await publishMusic(items, agent, config.did, { pds, verifyOnly });
  // After the tracks: each companion pins the CID its fm.plyr.track record settled on.
  await publishCompanions(companions, items, agent, config.did, { verifyOnly });
  // Last, so trouble on plyr.fm's side can't hold back the records themselves.
  await verifyIndexed(published);
}
