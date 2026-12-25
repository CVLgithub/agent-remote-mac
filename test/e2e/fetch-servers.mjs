// Downloads the server versions named as arguments (default: all in test/servers.json), checks their SHA-256 and prints
// the SERVERS value for run.mjs. There is no server archive for Intel Macs, so there the official app runs as plain Node.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const pinned = JSON.parse(readFileSync(join(root, "test/servers.json"), "utf8"));
const platform = `${process.platform}-${process.arch}`;
const store = process.env.SERVER_CACHE ?? join(root, "build/servers");
const { repository } = JSON.parse(readFileSync(join(root, "upstream.json"), "utf8"));
const versions = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(pinned);

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function fetchServer(version) {
  const expected = pinned[version]?.[platform];
  if (!expected) throw new Error(`test/servers.json has no ${platform} server for ${version}.`);
  const name = process.platform === "darwin" ? `T3-Code-${version}-x64.zip` : `t3-${version}-${platform}.tar.gz`;
  const folder = join(store, version);
  if (!existsSync(folder)) {
    mkdirSync(store, { recursive: true });
    const archive = join(store, name);
    const url = `${repository.replace(/\.git$/, "")}/releases/download/v${version}/${name}`;
    execFileSync("curl", ["-fsSL", "--retry", "3", "-o", archive, url]);
    const actual = await sha256(archive);
    if (actual !== expected) throw new Error(`${name} has the wrong checksum: ${actual}`);
    const partial = `${folder}.partial`;
    rmSync(partial, { recursive: true, force: true });
    mkdirSync(partial);
    if (process.platform === "darwin") execFileSync("ditto", ["-x", "-k", archive, partial]);
    else execFileSync("tar", ["-xzf", archive, "-C", partial, "--strip-components=1"]);
    rmSync(archive);
    renameSync(partial, folder);
  }
  if (process.platform !== "darwin") return { version, command: [join(folder, "t3")] };
  const app = readdirSync(folder).find((entry) => entry.endsWith(".app"));
  const contents = join(folder, app, "Contents");
  return {
    version,
    command: [join(contents, "MacOS", app.replace(/\.app$/, "")), join(contents, "Resources/app.asar/apps/server/dist/bin.mjs")],
    env: { ELECTRON_RUN_AS_NODE: "1" },
  };
}

console.log(JSON.stringify(await Promise.all(versions.map(fetchServer))));
