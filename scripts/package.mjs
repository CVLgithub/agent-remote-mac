// Assembles the app from the prebuilt Electron, dist/app and dist/web.
//   node scripts/package.mjs darwin                   "out/Agent Remote.app"; on a Mac also signed and zipped
//   node scripts/package.mjs linux <electron folder>  out/linux, the same app.asar and fuses for the start test
import { createPackage } from "@electron/asar";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { asarIntegrity, setFuses } from "./harden.mjs";
import { buildPlist, parsePlist } from "./plist.mjs";
import { versions } from "./version.mjs";

const root = resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const json = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
const manifest = json("package.json");
const NAME = "Agent Remote";
const ID = "io.github.cvlgithub.agent-remote";
const out = join(root, "out");
const run = (command, ...args) => execFileSync(command, args, { stdio: "inherit" });

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/** Packs the two bundles and the web UI into one app.asar. */
export async function packAsar(destination) {
  await mkdir(out, { recursive: true });
  const stage = await mkdtemp(join(out, "stage-"));
  try {
    for (const file of ["main.cjs", "preload.cjs", "package.json"]) await cp(join(root, "dist/app", file), join(stage, file));
    await cp(join(root, "dist/web"), join(stage, "web"), { recursive: true });
    await createPackage(stage, destination);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

/** The archive is checked against the hash pinned in the npm package of the same version. */
async function electronArchive() {
  const electron = manifest.devDependencies.electron;
  const archive = `electron-v${electron}-darwin-x64.zip`;
  const cache = process.env.ELECTRON_CACHE ?? join(root, "build/electron");
  const file = join(cache, archive);
  const expected = require("electron/checksums.json")[archive];
  if ((await sha256(file).catch(() => null)) !== expected) {
    await mkdir(cache, { recursive: true });
    run("curl", "-fsSL", "--retry", "3", "-o", file, `https://github.com/electron/electron/releases/download/v${electron}/${archive}`);
    if ((await sha256(file)) !== expected) throw new Error(`Checksum of ${archive} is wrong.`);
  }
  return file;
}

async function editPlist(file, edit) {
  const plist = parsePlist(await readFile(file, "utf8"));
  edit(plist);
  await writeFile(file, buildPlist(plist));
}

async function packageDarwin() {
  const version = versions(process.env.APP_VERSION?.trim() || manifest.version, json("upstream.json").tag);
  const app = join(out, `${NAME}.app`);
  const unpacked = join(out, "electron");
  const mac = process.platform === "darwin";
  const archive = await electronArchive();
  await rm(app, { recursive: true, force: true });
  await rm(unpacked, { recursive: true, force: true });
  await mkdir(unpacked, { recursive: true });
  // Both keep the symlinks inside the frameworks.
  if (mac) run("ditto", "-x", "-k", archive, unpacked);
  else run("unzip", "-q", archive, "-d", unpacked);
  await rename(join(unpacked, "Electron.app"), app);

  const frameworks = join(app, "Contents/Frameworks");
  for (const suffix of ["", " (GPU)", " (Plugin)", " (Renderer)"]) {
    const helper = join(frameworks, `${NAME} Helper${suffix}.app`);
    await rename(join(frameworks, `Electron Helper${suffix}.app`), helper);
    await rename(join(helper, "Contents/MacOS", `Electron Helper${suffix}`), join(helper, "Contents/MacOS", `${NAME} Helper${suffix}`));
    const kind = suffix.replace(/[ ()]/g, "");
    await editPlist(join(helper, "Contents/Info.plist"), (plist) => {
      Object.assign(plist, {
        CFBundleIdentifier: `${ID}.helper${kind ? `.${kind}` : ""}`,
        CFBundleName: `${NAME} Helper${suffix}`,
        CFBundleExecutable: `${NAME} Helper${suffix}`,
        CFBundleDisplayName: `${NAME} Helper${suffix}`,
      });
    });
  }
  await rename(join(app, "Contents/MacOS/Electron"), join(app, "Contents/MacOS", NAME));

  const resources = join(app, "Contents/Resources");
  await rm(join(resources, "default_app.asar"));
  await rm(join(resources, "electron.icns"));
  run(process.execPath, join(root, "scripts/make-icons.mjs"));
  await cp(join(root, "dist/icons/icon.icns"), join(resources, "icon.icns"));
  await packAsar(join(resources, "app.asar"));
  const licenses = join(resources, "licenses");
  await mkdir(licenses);
  await cp(join(root, "LICENSE"), join(licenses, "Agent-Remote.txt"));
  await cp(join(root, "LICENSES/T3-Code-MIT.txt"), join(licenses, "T3-Code-MIT.txt"));
  await cp(join(unpacked, "LICENSE"), join(licenses, "Electron.txt"));
  await cp(join(unpacked, "LICENSES.chromium.html"), join(licenses, "LICENSES.chromium.html"));
  await rm(unpacked, { recursive: true, force: true });

  await editPlist(join(app, "Contents/Info.plist"), (plist) => {
    Object.assign(plist, {
      CFBundleIdentifier: ID,
      CFBundleName: NAME,
      CFBundleDisplayName: NAME,
      CFBundleExecutable: NAME,
      CFBundleIconFile: "icon.icns",
      CFBundleShortVersionString: version.app,
      CFBundleVersion: version.bundleVersion,
      T3CodeVersion: version.t3,
      CFBundleDevelopmentRegion: "de",
      LSMinimumSystemVersion: "10.15",
      LSApplicationCategoryType: "public.app-category.developer-tools",
      NSHumanReadableCopyright: "Inoffizieller Client, nicht mit T3 Tools, Inc. verbunden.",
      NSMicrophoneUsageDescription: "Agent Remote nimmt nur auf, wenn du die Spracheingabe startest. Den Text erkennt dein verbundener Rechner.",
      ElectronAsarIntegrity: { "Resources/app.asar": asarIntegrity(join(resources, "app.asar")) },
    });
    for (const key of ["NSCameraUsageDescription", "NSBluetoothAlwaysUsageDescription", "NSBluetoothPeripheralUsageDescription", "NSAudioCaptureUsageDescription"]) {
      delete plist[key];
    }
  });
  await setFuses(app);

  if (!mac) return console.log(`Assembled out/${NAME}.app, unsigned: signing and zipping need a Mac.`);
  run("xattr", "-cr", app);
  // There is no Apple developer account: an ad-hoc signature is what lets the app start at all after Gatekeeper is told to.
  run("codesign", "--force", "--deep", "--sign", "-", app);
  run("codesign", "--verify", "--deep", "--strict", "--verbose=1", app);
  const zip = join(out, version.zip);
  await rm(zip, { force: true });
  run("ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", app, zip);
  await writeFile(`${zip}.sha256`, `${await sha256(zip)}  ${version.zip}\n`);
  run("du", "-sh", app, zip);
}

async function packageLinux(electron) {
  if (!electron) throw new Error("Give the folder of a Linux Electron.");
  const target = join(out, "linux");
  await rm(target, { recursive: true, force: true });
  await cp(resolve(electron), target, { recursive: true, verbatimSymlinks: true });
  await rm(join(target, "resources/default_app.asar"), { force: true });
  await packAsar(join(target, "resources/app.asar"));
  await setFuses(join(target, "electron"));
  console.log("Assembled out/linux with app.asar and fuses.");
}

const [target, electron] = process.argv.slice(2);
if (target === "darwin") await packageDarwin();
else if (target === "linux") await packageLinux(electron);
else throw new Error("Usage: node scripts/package.mjs darwin | linux <electron folder>");
