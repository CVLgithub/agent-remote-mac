// Bundles one source file and imports it, with a stand-in for Electron.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

export const root = new URL("../..", import.meta.url).pathname;

const STUB =
  "export const ipcRenderer = { invoke: async () => null, on() {}, off() {}, removeListener() {}, sendSync: () => false };" +
  "export const webFrame = {}; export const webUtils = {}; export const contextBridge = {};";

export async function load(entry, electron = STUB) {
  const { outputFiles } = await build({
    entryPoints: [`${root}${entry}`], bundle: true, format: "esm", platform: "node", write: false,
    // Packages written for CommonJS, such as ws, ask for Node's modules through `require`.
    banner: { js: `import { createRequire } from "node:module"; const require = createRequire(${JSON.stringify(import.meta.url)});` },
    plugins: [{
      name: "electron-stub",
      setup(b) {
        b.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: electron }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);
}

/** A folder that is gone when the test ends. */
export function folder(t) {
  const path = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "agent-remote-unit-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}
