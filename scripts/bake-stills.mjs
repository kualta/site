/**
 * Takes the stills that stand in for the valley until it has loaded, one for each view: src/data/stills.json.
 * Run it again when the scenery, Ku or a camera has changed: bun run build && bun run preview, then
 * node scripts/bake-stills.mjs http://127.0.0.1:4321
 */
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import sharp from "sharp";

const origin = process.argv[2] ?? "http://127.0.0.1:4321";
const PAGES = {
  kualta: "/",
  contacts: "/links",
  join: "/join",
  projects: "/projects",
  music: "/music",
  feed: "/feed",
  articles: "/posts",
  404: "/nothing-here",
};
// the scene draws a pixel for every four of the page, and a still has as many as the scene would in a window this big
const SHOTS = {
  day: { width: 1600, height: 1000, theme: "light" },
  night: { width: 1600, height: 1000, theme: "dark" },
  tallDay: { width: 520, height: 1125, theme: "light" },
  tallNight: { width: 520, height: 1125, theme: "dark" },
};

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--use-angle=metal"] });

async function take(path, { width, height, theme }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  await page.addInitScript((theme) => {
    localStorage.setItem("theme", theme);
    // time stands still, so this is the frame the scene opens on
    const next = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (draw) => next(() => draw(1000));
    performance.now = () => 1000;
    // the look's own pixels without its dots, which would only come out of the compression as specks
    const { shaderSource } = WebGL2RenderingContext.prototype;
    WebGL2RenderingContext.prototype.shaderSource = function (shader, source) {
      shaderSource.call(this, shader, source.replace(/float level = floor[^;]*;/, "float level = y;"));
    };
  }, theme);
  await page.goto(origin + path);
  await page.addStyleTag({
    content:
      "body > :not(#valley) { display: none !important } .valley-view { border-radius: 0 !important } .valley-view::before, .valley-view::after { display: none !important } .valley-view canvas { transition: none !important }",
  });
  await page.waitForSelector(".valley-view canvas[data-ready]");
  await page.waitForTimeout(500);
  const shot = await page.locator(".valley-view").screenshot();
  await page.close();
  const still = await sharp(shot)
    .resize(width / 4)
    .webp({ quality: 55, effort: 6, smartSubsample: true })
    .toBuffer();
  return still.toString("base64");
}

const stills = {};
for (const [name, path] of Object.entries(PAGES)) {
  const shots = Object.entries(SHOTS).map(async ([shot, how]) => [shot, await take(path, how)]);
  stills[name] = Object.fromEntries(await Promise.all(shots));
  console.log(name, ...Object.values(stills[name]).map(({ length }) => length));
}
await browser.close();
writeFileSync("src/data/stills.json", `${JSON.stringify(stills, null, 2)}\n`);
