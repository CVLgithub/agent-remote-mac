// The app is a client and nothing else. These checks run on the built bundles and the web patches.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { build } from "esbuild";
import { load, root } from "./load.mjs";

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

test("the pinned upstream release is an exact tag and commit", () => {
  const upstream = JSON.parse(readFileSync(`${root}upstream.json`, "utf8"));
  assert.match(upstream.tag, /^v\d+\.\d+\.\d+$/);
  assert.match(upstream.commit, /^[0-9a-f]{40}$/);
});
