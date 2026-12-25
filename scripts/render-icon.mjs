// Development helper: renders icon.svg to the committed PNG sizes. Usage: node scripts/render-icon.mjs <chromium>
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

const chromium = process.argv[2];
if (!chromium) throw new Error("Pass the path of a Chromium binary.");
const root = new URL("..", import.meta.url).pathname;
const svg = await readFile(`${root}build-resources/icon.svg`, "utf8");
const temp = await mkdtemp(`${tmpdir()}/icon-`);
await mkdir(`${root}build-resources/icons`, { recursive: true });
try {
  for (const size of [16, 32, 64, 128, 180, 192, 256, 512, 1024]) {
    const page = `${temp}/${size}.html`;
    await writeFile(page, `<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await promisify(execFile)(chromium, [
      "--headless", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000",
      `--user-data-dir=${temp}/profile`, `--window-size=${size},${size}`,
      `--screenshot=${root}build-resources/icons/${size}.png`, `file://${page}`,
    ]);
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
