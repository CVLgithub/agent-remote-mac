// Turns build-resources/icon-1024.png into icon.icns and the web icons. No image library needed at build time:
// the PNG sizes are committed, this only packs them. Re-render them with scripts/render-icon.mjs after editing icon.svg.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";

const root = new URL("..", import.meta.url).pathname;
const png = (size) => readFile(`${root}build-resources/icons/${size}.png`);

const ICNS_TYPES = { ic11: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };
const chunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32BE(data.length + 8, 4);
  return Buffer.concat([head, data]);
};
const entries = await Promise.all(Object.entries(ICNS_TYPES).map(async ([type, size]) => chunk(type, await png(size))));
const out = `${root}dist/icons`;
await mkdir(out, { recursive: true });
await writeFile(`${out}/icon.icns`, chunk("icns", Buffer.concat(entries)));

// favicon.ico with one embedded PNG.
const ico32 = await png(32);
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.set([32, 32, 0, 0, 1, 0, 32, 0], 6);
header.writeUInt32LE(ico32.length, 14);
header.writeUInt32LE(22, 18);
await writeFile(`${out}/favicon.ico`, Buffer.concat([header, ico32]));

const web = { "apple-touch-icon.png": 180, "favicon-16x16.png": 16, "favicon-32x32.png": 32, "icon-192x192.png": 192, "icon-512x512.png": 512 };
await Promise.all(Object.entries(web).map(([name, size]) => copyFile(`${root}build-resources/icons/${size}.png`, `${out}/${name}`)));
console.log("Icons written to dist/icons");
