// Version scheme, property lists, the Chromium 128 check and the log filter.
import assert from "node:assert/strict";
import { createPackage } from "@electron/asar";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkWeb, inspectAsset } from "../../scripts/check-web.mjs";
import { checkPlist } from "../../scripts/check-app.mjs";
import { asarIntegrity } from "../../scripts/harden.mjs";
import { buildPlist, parsePlist } from "../../scripts/plist.mjs";
import { redact } from "../../scripts/redact.mjs";
import { versions } from "../../scripts/version.mjs";
import { folder } from "./load.mjs";

const json = (file) => JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"));

test("versions are valid for macOS and name the T3 Code release", () => {
  assert.deepEqual(versions("0.1.0", "v0.1.17"), {
    app: "0.1.0", t3: "0.1.17", bundleVersion: "100.117", zip: "Agent-Remote-0.1.0-t3-0.1.17-macos10.15-x64.zip",
  });
  assert.equal(versions("1.2.3", "v10.0.4").bundleVersion, "10203.100004");
  for (const bad of ["0.1", "0.1.0-beta", "1.0.100", ""]) assert.throws(() => versions(bad, "v0.1.17"), /version/, bad);
  assert.throws(() => versions("0.1.0", "v0.1.16-nightly.20261212.6106"), /tag/);
  versions(json("package.json").version, json("upstream.json").tag);
});

test("property lists survive reading and writing", () => {
  const value = { a: "x < y & \"z\"", b: true, c: false, d: 3, e: ["1", { f: "" }], g: {}, h: [] };
  assert.deepEqual(parsePlist(buildPlist(value)), value);
  assert.deepEqual(parsePlist('<?xml version="1.0"?>\n<plist version="1.0">\n<dict>\n\t<key>k</key>\n\t<string>&#x41;&amp;lt;</string>\n</dict>\n</plist>\n'), { k: "A&lt;" });
  assert.throws(() => parsePlist("bplist00..."), /Binary/);
  assert.throws(() => parsePlist("<plist><dict><key>a</key>"), /end/);
});

test("Info.plist is checked against app.asar", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "plist-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, "main.cjs"), "");
  const archive = join(folder, "..", `${folder.split("/").at(-1)}.asar`);
  t.after(() => rmSync(archive, { force: true }));
  await createPackage(folder, archive);
  const good = {
    LSMinimumSystemVersion: "10.15", CFBundleShortVersionString: "0.1.0", CFBundleVersion: "100.117", T3CodeVersion: "0.1.17",
    NSMicrophoneUsageDescription: "…", ElectronAsarIntegrity: { "Resources/app.asar": asarIntegrity(archive) },
  };
  assert.deepEqual(checkPlist(good, archive), []);
  const bad = {
    ...good, CFBundleShortVersionString: "0.1.0-beta", CFBundleVersion: "v1",
    ElectronAsarIntegrity: { "Resources/app.asar": { algorithm: "SHA256", hash: "0".repeat(64) } },
  };
  assert.equal(checkPlist(bad, archive).length, 3);
});

test("a T3 logo in the built UI is an error, icons of other products are not", async (t) => {
  const web = folder(t);
  mkdirSync(join(web, "assets"));
  for (const name of ["t3-black-web-apple-touch-180-Ab12.png", "claude-Ab12.svg", "icon-512x512.png", "t3-core-Ab12.js"]) writeFileSync(join(web, "assets", name), "");
  assert.deepEqual((await checkWeb(web)).errors, ["assets/t3-black-web-apple-touch-180-Ab12.png: a T3 logo"]);
});

test("the Chromium 128 check finds newer APIs and syntax, but not guarded or older ones", async () => {
  const apis = async (code, file = "a.js") => (await inspectAsset(file, code)).map((found) => found.api);
  assert.deepEqual(await apis("new Map().getOrInsertComputed(1, () => 2)"), ["getOrInsertComputed"]);
  assert.deepEqual(await apis("const n = Math.sumPrecise([1])"), ["Math.sumPrecise"]);
  assert.deepEqual(await apis("Uint8Array.fromBase64('')"), ["Uint8Array.fromBase64"]);
  assert.deepEqual(await apis("{ using x = y(); }"), ["`using` declarations"]);
  assert.match((await apis("const = 1"))[0], /^syntax/);
  assert.deepEqual(await apis("a { color: contrast-color(red) }", "a.css"), ["CSS contrast-color()"]);
  for (const fine of [
    "Promise.try(f); new Set().union(s); Object.groupBy(a, f); Array.fromAsync(a)",
    "const n = typeof Math.sumPrecise === 'function' ? Math.sumPrecise(a) : sum(a)",
    "if (Uint8Array.fromBase64) Uint8Array.fromBase64(a)",
    'n({target:"Math",stat:!0},{sumPrecise:function(e){}}); Math.sumPrecise(a)',
    "Map.prototype.getOrInsertComputed ??= polyfill; m.getOrInsertComputed(1, f)",
  ]) {
    assert.deepEqual(await apis(fine), [], fine);
  }
});

test("pairing links and tokens never reach a log", () => {
  const text = redact('fill("http://127.0.0.1:1/pair#token=ABC123") then ws://x/ws?wsTicket=1&token=SECRET Authorization: Bearer abcdefghijklmnop');
  assert.doesNotMatch(text, /ABC123|SECRET|abcdefghijklmnop/);
  assert.equal(redact("  12.3s  server 0.1.17 is up"), "  12.3s  server 0.1.17 is up");
});
