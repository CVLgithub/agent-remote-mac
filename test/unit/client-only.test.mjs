// The app is a client and nothing else. These checks run on the built bundles and the web patches.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { build } from "esbuild";

const root = new URL("../..", import.meta.url).pathname;

async function load(entry) {
  const { outputFiles } = await build({
    entryPoints: [`${root}${entry}`], bundle: true, format: "esm", platform: "node", write: false,
    plugins: [{
      name: "electron-stub",
      setup(b) {
        b.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: "export const ipcRenderer = { invoke: async () => null, on() {}, off() {}, removeListener() {}, sendSync: () => false };" +
            "export const webFrame = {}; export const webUtils = {}; export const contextBridge = {};",
        }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);
}

test("the local environment is off and cannot be switched on", async () => {
  const { createBridge } = await load("src/preload/bridge.ts");
  const bridge = createBridge({ platform: "darwin", locale: "de-DE", languages: ["de"], appVersion: "0.0.0" });
  assert.equal(bridge.getLocalEnvironmentEnabled(), false);
  assert.equal("setLocalEnvironmentEnabled" in bridge, false);
});

test("the main process cannot start other programs", async () => {
  const { outputFiles } = await build({
    entryPoints: [`${root}src/main/index.ts`], bundle: true, platform: "node", format: "cjs", write: false,
    external: ["electron", "bufferutil", "utf-8-validate"],
  });
  const code = outputFiles[0].text;
  assert.doesNotMatch(code, /require\("(node:)?(child_process|worker_threads|cluster)"\)|utilityProcess|autoUpdater/);
});

test("only web and mail links leave the app", async () => {
  const { externalUrl } = await load("src/main/links.ts");
  assert.equal(externalUrl("https://example.com/a?b=c#d"), "https://example.com/a?b=c#d");
  assert.equal(externalUrl("mailto:demo@example.com"), "mailto:demo@example.com");
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "agent-remote://app/", "ssh://example.com", "https://user:pw@example.com", "x", ""]) {
    assert.equal(externalUrl(bad), null, bad);
  }
});

test("the pinned upstream release is an exact tag and commit", () => {
  const upstream = JSON.parse(readFileSync(`${root}upstream.json`, "utf8"));
  assert.match(upstream.tag, /^v\d+\.\d+\.\d+$/);
  assert.match(upstream.commit, /^[0-9a-f]{40}$/);
});
