import { existsSync } from "node:fs";
import sharp from "sharp";

/** Twice the feed's column, so a cover stays sharp on a dense screen. */
const WIDTH = 1280;
const HEIGHT = 640;

/** The feed's small copy of an article's image, made the first time it is missing. Delete it to have it made again. */
export async function articleCover(slug, preview) {
  if (!preview?.startsWith("/")) return undefined;
  const source = `public${preview}`;
  if (!existsSync(source)) return undefined;
  const cover = `/images/posts/${slug}/cover.webp`;
  const file = `public${cover}`;
  if (!existsSync(file))
    await sharp(source).resize(WIDTH, HEIGHT, { fit: "cover", position: "attention" }).webp({ quality: 78 }).toFile(file);
  return cover;
}
