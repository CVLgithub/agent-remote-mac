// All checks of the finished app that work on any system. check-package.sh adds Apple's own tools on a Mac.
//   node scripts/check-app.mjs "out/Agent Remote.app"
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkClient } from "./check-client.mjs";
import { checkMachOFolder } from "./check-macho.mjs";
import { asarIntegrity, checkFuses } from "./harden.mjs";
import { parsePlist } from "./plist.mjs";

export function checkPlist(plist, archive) {
  const errors = [];
  if (plist.LSMinimumSystemVersion !== "10.15") errors.push(`LSMinimumSystemVersion is ${plist.LSMinimumSystemVersion}`);
  if (!/^\d+\.\d+\.\d+$/.test(plist.CFBundleShortVersionString)) errors.push("CFBundleShortVersionString is not 1.2.3");
  if (!/^\d+(\.\d+){0,2}$/.test(plist.CFBundleVersion)) errors.push("CFBundleVersion is not made of numbers and dots");
  if (!plist.T3CodeVersion) errors.push("T3CodeVersion is missing");
  if (!plist.NSMicrophoneUsageDescription) errors.push("the microphone text is missing");
  const recorded = plist.ElectronAsarIntegrity ?? {};
  const expected = asarIntegrity(archive);
  if (Object.keys(recorded).join() !== "Resources/app.asar" || recorded["Resources/app.asar"].hash !== expected.hash) {
    errors.push("ElectronAsarIntegrity does not match app.asar");
  }
  return errors;
}

export async function checkApp(app) {
  const { found, errors } = checkMachOFolder(app);
  if (found.length < 10) errors.push(`only ${found.length} Mach-O files found; the check itself looks broken`);
  errors.push(...checkClient(app));
  const plist = parsePlist(readFileSync(join(app, "Contents/Info.plist"), "utf8"));
  errors.push(...checkPlist(plist, join(app, "Contents/Resources/app.asar")));
  errors.push(...(await checkFuses(app)));
  return { found, errors };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { found, errors } = await checkApp(resolve(process.argv[2]));
  for (const { name, archs, minimum } of found) console.log(`ok  macOS ${minimum}  ${archs}  ${name}`);
  for (const error of errors) console.error(`::error::${error}`);
  if (!errors.length) console.log(`Checked ${found.length} Mach-O files: x86_64, macOS 10.15 or older, client only, fuses and integrity set.`);
  process.exit(errors.length ? 1 : 0);
}
