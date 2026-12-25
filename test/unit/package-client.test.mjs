// "A client only": a server copied into the package on purpose must be found.
import assert from "node:assert/strict";
import { createPackage } from "@electron/asar";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { checkClient } from "../../scripts/check-client.mjs";

const MACHO = Buffer.from("cffaedfe07000001", "hex");
const ELF = Buffer.from("\x7fELF\x02\x01\x01\x00", "latin1");

function write(root, files) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
}

/** A made-up app as the packaging builds it, plus whatever a test smuggles in. */
async function app(t, { inAsar = {}, inBundle = {}, link } = {}) {
  const root = mkdtempSync(join(tmpdir(), "client-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stage = join(root, "stage");
  write(stage, {
    "main.cjs": "", "preload.cjs": "", "package.json": "{}", "web/index.html": "<!doctype html>",
    // Web assets named after providers and runtimes are fine.
    "web/assets/claude-B1x.svg": "<svg/>", "web/assets/codex-C2y.png": "png", "web/assets/opencode-D3z.js": "export {}",
    "web/assets/node-E4w.js": "export {}", "web/assets/server-F5v.js": "export {}", "web/assets/t3-G6u.woff2": "font",
    ...inAsar,
  });
  const bundle = join(root, "Agent Remote.app");
  write(bundle, {
    "Contents/Info.plist": "", "Contents/PkgInfo": "", "Contents/MacOS/Agent Remote": MACHO,
    "Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework": MACHO,
    "Contents/Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt": MACHO,
    "Contents/Resources/icon.icns": "icns", "Contents/Resources/de.lproj/locale.pak": "",
    "Contents/Resources/licenses/Electron.txt": "MIT",
    ...inBundle,
  });
  await createPackage(stage, join(bundle, "Contents/Resources/app.asar"));
  if (link) symlinkSync(link, join(bundle, "Contents/Resources/licenses/link"));
  return bundle;
}

test("a clean client passes", async (t) => {
  assert.deepEqual(checkClient(await app(t)), []);
});

const smuggled = {
  "the server binary": { inBundle: { "Contents/Resources/t3": ELF } },
  "the server binary next to the app's": { inBundle: { "Contents/MacOS/t3": MACHO } },
  "the server script": { inAsar: { "web/bin.mjs": "serve()" } },
  "the server folder": { inAsar: { "apps/server/dist/index.js": "" } },
  "the server folder among the web files": { inAsar: { "web/apps/server/a.js": "" } },
  "a server archive": { inBundle: { "Contents/Resources/server.asar": "" } },
  "packages": { inAsar: { "node_modules/ws/index.js": "" } },
  "a native module": { inAsar: { "web/assets/pty.node": "" } },
  "a provider CLI": { inBundle: { "Contents/Resources/licenses/claude": "" } },
  "a platform build of a CLI": { inAsar: { "web/assets/codex-x86_64-apple-darwin": "" } },
  "a program under a harmless name": { inAsar: { "web/assets/logo-H7t.png": MACHO } },
  "a script under a harmless name": { inBundle: { "Contents/Resources/licenses/notes.txt": "#!/bin/sh\n" } },
  "an updater configuration": { inBundle: { "Contents/Resources/app-update.yml": "" } },
  "an unpacked app folder": { inBundle: { "Contents/Resources/app/main.cjs": "" } },
  "an unknown framework": { inBundle: { "Contents/Frameworks/Extra.framework/Extra": MACHO } },
  "a second main program": { inBundle: { "Contents/MacOS/helper": MACHO } },
  "a link out of the app": { link: "/bin/sh" },
};
for (const [what, extra] of Object.entries(smuggled)) {
  test(`finds ${what}`, async (t) => {
    assert.notDeepEqual(checkClient(await app(t, extra)), []);
  });
}
