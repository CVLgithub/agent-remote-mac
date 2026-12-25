// Downloads the server versions named as arguments (default: all in test/servers.json), checks their SHA-256 and prints
// the SERVERS value for run.mjs. With --digest-from-api (or ALLOW_API_DIGEST=true) a version without an entry is checked
// against the digest GitHub records for the release asset; without it such a version is refused. There is no server archive for Intel Macs, so there the official app runs as plain Node.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const pinned = JSON.parse(readFileSync(join(root, "test/servers.json"), "utf8"));
const platform = `${process.platform}-${process.arch}`;
const store = process.env.SERVER_CACHE ?? join(root, "build/servers");
const { repository } = JSON.parse(readFileSync(join(root, "upstream.json"), "utf8"));
const args = process.argv.slice(2);
const fromApi = args.includes("--digest-from-api") || process.env.ALLOW_API_DIGEST === "true";
const named = args.filter((arg) => arg !== "--digest-from-api");
const versions = named.length ? named : Object.keys(pinned);

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function apiDigest(version, name) {
  const api = `${repository.replace(/\.git$/, "").replace("//github.com/", "//api.github.com/repos/")}/releases/tags/v${version}`;
  const headers = process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {};
  const response = await fetch(api, { headers });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for release v${version}.`);
  const digest = (await response.json()).assets?.find((asset) => asset.name === name)?.digest;
  const hex = /^sha256:([0-9a-f]{64})$/.exec(digest ?? "")?.[1];
  if (!hex) throw new Error(`GitHub has no SHA-256 for ${name}.`);
  // stdout carries the SERVERS value.
  console.error(`${name}: not pinned in test/servers.json, using GitHub's digest ${hex}`);
  return hex;
}

async function fetchServer(version) {
  if (!/^\d+\.\d+\.\d+(-nightly\.\d+\.\d+)?$/.test(version)) throw new Error(`Not a server version: ${version}`);
  if (!pinned[version]?.[platform] && !fromApi) throw new Error(`test/servers.json has no ${platform} server for ${version}.`);
  const name = process.platform === "darwin" ? `T3-Code-${version}-x64.zip` : `t3-${version}-${platform}.tar.gz`;
  const folder = join(store, version);
  if (!existsSync(folder)) {
    const expected = pinned[version]?.[platform] ?? (await apiDigest(version, name));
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
