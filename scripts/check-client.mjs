// A client only: the app may not carry a T3 server, a provider CLI, native modules, packages or an updater.
//   node scripts/check-client.mjs "out/Agent Remote.app"
import { extractFile, listPackage, statFile } from "@electron/asar";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { entries, headOf, isMachO, walk } from "./check-macho.mjs";

// Names are compared as a whole and without extension, so web assets such as claude-Ab12.svg do not match.
const PROGRAM = /^(t3|node|bun|deno|codex|claude|opencode|fx|gemini|cursor-agent)([-_][^.]*)?$/i;

export function forbiddenName(path) {
  const parts = path.split("/");
  const name = parts.at(-1);
  if (parts.includes("node_modules")) return "a package folder";
  if (parts.includes("app.asar.unpacked")) return "unpacked app files";
  if (/(^|\/)apps\/server(\/|$)/.test(path)) return "the server";
  if (/\.node$/i.test(name)) return "a native module";
  if (/^(bin|server)\.(mjs|cjs)$/i.test(name) || name === "server.asar") return "a server runtime";
  if (/^(dev-)?app-update\.ya?ml$/i.test(name)) return "an updater configuration";
  if (PROGRAM.test(name)) return "a server or provider program";
  return null;
}

const isProgram = (head) =>
  isMachO(head) || head.subarray(0, 4).toString("latin1") === "\x7fELF" || head.subarray(0, 2).toString("latin1") === "#!";

const APP_FILES = /^(main\.cjs|preload\.cjs|package\.json|web(\/.*)?)$/;
const FRAMEWORKS = /^(Electron Framework|Mantle|ReactiveObjC|Squirrel)\.framework$|^Agent Remote Helper( \((GPU|Plugin|Renderer)\))?\.app$/;

/** Everything that is wrong with the app code inside app.asar. */
export function checkAsar(archive) {
  const errors = [];
  for (const entry of listPackage(archive, { isPack: false })) {
    const path = entry.replaceAll("\\", "/").replace(/^\//, "");
    const reason = forbiddenName(path);
    if (reason) errors.push(`app.asar/${path}: ${reason}`);
    else if (!APP_FILES.test(path)) errors.push(`app.asar/${path}: unexpected file next to the app code`);
    const info = statFile(archive, path, false);
    if (info.files) continue;
    if (info.link !== undefined || info.unpacked) errors.push(`app.asar/${path}: links and unpacked files are not allowed`);
    else if (!reason && isProgram(extractFile(archive, path, false).subarray(0, 8))) errors.push(`app.asar/${path}: an executable`);
  }
  return errors;
}

export function checkClient(app) {
  const errors = [];
  const contents = join(app, "Contents");
  const resources = join(contents, "Resources");
  const real = realpathSync(app);
  for (const { path, entry } of entries(app)) {
    const name = relative(app, path);
    const reason = forbiddenName(name);
    if (reason) errors.push(`${name}: ${reason}`);
    if (!entry.isSymbolicLink()) continue;
    const target = existsSync(path) ? realpathSync(path) : null;
    if (!target?.startsWith(`${real}/`)) errors.push(`${name}: a link that leaves the app or leads nowhere`);
  }
  for (const file of walk(resources)) {
    if (isProgram(headOf(file))) errors.push(`${relative(app, file)}: an executable among the resources`);
  }
  const only = (folder, allowed) => {
    for (const name of existsSync(folder) ? readdirSync(folder) : []) {
      if (!allowed(name)) errors.push(`${relative(app, folder)}/${name}: does not belong into the app`);
    }
  };
  only(resources, (name) => name === "app.asar" || name === "icon.icns" || name === "licenses" || name.endsWith(".lproj"));
  only(join(contents, "MacOS"), (name) => name === basename(app, ".app"));
  only(join(contents, "Frameworks"), (name) => FRAMEWORKS.test(name));
  const archive = join(resources, "app.asar");
  if (existsSync(archive)) errors.push(...checkAsar(archive));
  else errors.push("Contents/Resources/app.asar is missing");
  return errors;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const errors = checkClient(process.argv[2]);
  for (const error of errors) console.error(`::error::${error}`);
  if (!errors.length) console.log("Client only: no server, no provider CLI, no native modules, no updater.");
  process.exit(errors.length ? 1 : 0);
}
