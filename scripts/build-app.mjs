// Bundles the main process and the preload into two files. Nothing else ships as JavaScript of ours.
import { build } from "esbuild";
import { mkdir, writeFile, readFile } from "node:fs/promises";

const root = new URL("..", import.meta.url).pathname;
const manifest = JSON.parse(await readFile(`${root}package.json`, "utf8"));
const version = process.env.APP_VERSION?.trim() || manifest.version;
const out = `${root}dist/app`;
await mkdir(out, { recursive: true });

const shared = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["electron", "bufferutil", "utf-8-validate"],
  legalComments: "inline",
  logLevel: "warning",
  absWorkingDir: root,
};
await Promise.all([
  build({ ...shared, entryPoints: ["src/main/index.ts"], outfile: `${out}/main.cjs` }),
  build({ ...shared, entryPoints: ["src/preload/index.ts"], outfile: `${out}/preload.cjs`, target: "chrome128" }),
  writeFile(
    `${out}/package.json`,
    `${JSON.stringify({ name: manifest.name, productName: manifest.productName, version, main: "main.cjs" }, null, 2)}\n`,
  ),
]);
console.log(`Built app ${version} in dist/app`);
