// Points upstream.json at another T3 Code release:  node scripts/set-upstream.mjs v0.1.18 [commit]
// Without a commit, the one the tag points at right now is pinned.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../upstream.json", import.meta.url);
const upstream = JSON.parse(readFileSync(file, "utf8"));
const [tag, given] = process.argv.slice(2);
if (!/^v\d+\.\d+\.\d+$/.test(tag ?? "")) throw new Error(`Not a release tag: "${tag ?? ""}"`);

let commit = given;
if (!commit) {
  const refs = execFileSync("git", ["ls-remote", upstream.repository, `refs/tags/${tag}`, `refs/tags/${tag}^{}`], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => line.split("\t"));
  // An annotated tag lists the commit behind it with ^{}.
  commit = (refs.find(([, ref]) => ref.endsWith("^{}")) ?? refs[0])?.[0];
}
if (!/^[0-9a-f]{40}$/.test(commit ?? "")) throw new Error(`No commit for ${tag}.`);
writeFileSync(file, `${JSON.stringify({ ...upstream, tag, commit }, null, 2)}\n`);
console.log(`upstream.json: ${tag} ${commit}`);
