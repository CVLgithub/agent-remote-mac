// Everything the update and release workflows do outside of build.yml:
//   node scripts/update.mjs plan           which T3 Code release to build, if any
//   node scripts/update.mjs release-plan   version of a release made by hand
//   node scripts/update.mjs publish        dry run, test release or real update
//   node scripts/update.mjs publish-tag    release made by hand
//   node scripts/update.mjs report         one issue about a failed update
// Settings come from the environment only, never from the command line.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { github } from "./github.mjs";
import { releaseNotes, releaseTitle } from "./release-text.mjs";
import {
  BOT, BOT_EMAIL, compareTags, decide, failureIssue, failureIssues, isStableRelease, latestStable, logExcerpt,
  nextAppVersion, releaseTag, runMode, serverDigests, stableParts,
} from "./update-logic.mjs";
import { versions } from "./version.mjs";

const UPSTREAM = "pingdotgg/t3code";
const BROKEN_COMMIT = "0".repeat(40);
const TESTED_SERVERS = 4;

const readJson = (root, file) => JSON.parse(readFileSync(join(root, file), "utf8"));
const writeJson = (root, file, value) => writeFileSync(join(root, file), `${JSON.stringify(value, null, 2)}\n`);

/** The issues the workflow opened, in any state. */
const ownIssues = (api) => api.list(`/issues?state=all&creator=${encodeURIComponent(BOT)}`);

export async function plan({ api, env, root, commitOf }) {
  const upstream = readJson(root, "upstream.json");
  const injectFailure = env.INJECT_FAILURE === "true";
  const run = runMode({ event: env.EVENT, mode: env.MODE, injectFailure, ref: env.REF });
  const requested = env.TAG?.trim() || undefined;
  if (requested && !stableParts(requested)) throw new Error(`Not a stable release tag: ${requested}`);

  const newest = await api.request("/releases/latest", { repo: UPSTREAM });
  const latest = latestStable([newest, ...(await api.list("/releases", { repo: UPSTREAM, pages: 3 }))]);
  const decision = decide({
    pinned: upstream.tag, latest, requested, force: env.FORCE === "true", injectFailure, main: env.MAIN,
    issues: await ownIssues(api),
  });
  const outputs = { build: decision.build, reason: decision.reason, main: env.MAIN, mode: run.mode, test: run.test, report: run.report };
  if (!decision.build) return outputs;

  const release = await api.request(`/releases/tags/${decision.tag}`, { repo: UPSTREAM });
  if (!isStableRelease(release)) throw new Error(`${decision.tag} is not a stable release.`);
  // The pinned release keeps its pinned commit: a tag that moved since must not slip in.
  const commit = decision.tag === upstream.tag ? upstream.commit : commitOf(upstream.repository, decision.tag);
  const own = await api.list("/releases");
  const tags = [...own.map((entry) => entry.tag_name), ...(await api.list("/tags")).map((entry) => entry.name)];
  return {
    ...outputs,
    tag: decision.tag,
    commit,
    "build-commit": injectFailure ? BROKEN_COMMIT : commit,
    "app-version": nextAppVersion(readJson(root, "package.json").version, tags),
    servers: JSON.stringify(serverDigests(release)),
  };
}

/** Writes the new release into upstream.json, the version and test/servers.json. */
export function applyUpdate(root, { tag, commit, app, servers }) {
  writeJson(root, "upstream.json", { ...readJson(root, "upstream.json"), tag, commit });
  writeJson(root, "package.json", { ...readJson(root, "package.json"), version: app });
  const lock = readJson(root, "package-lock.json");
  lock.version = app;
  lock.packages[""].version = app;
  writeJson(root, "package-lock.json", lock);
  const known = readJson(root, "test/servers.json");
  const t3 = tag.slice(1);
  if (!servers || known[t3]) return;
  // Newest first. Each entry is a CI job of its own, so old ones drop out.
  writeJson(root, "test/servers.json", Object.fromEntries([[t3, servers], ...Object.entries(known)].slice(0, TESTED_SERVERS)));
}

/** The ZIP the Mac job built, after checking its name and checksum. */
export function builtZip(dir, app, tag) {
  const { zip } = versions(app, tag);
  const path = join(dir, zip);
  const sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
  const recorded = readFileSync(`${path}.sha256`, "utf8").split(/\s+/)[0];
  if (sha256 !== recorded) throw new Error(`${zip} does not match its .sha256 file.`);
  return { zip, path, sha256, files: [path, `${path}.sha256`] };
}

function notesFile(root, repository, tag, built, note) {
  const electron = readJson(root, "package.json").devDependencies.electron;
  const text = releaseNotes({ t3: tag.slice(1), electron, sha256: built.sha256, zip: built.zip, repository, note });
  const file = join(tmpdir(), `notes-${process.pid}.md`);
  writeFileSync(file, text);
  return { file, text };
}

/** Creates the release as a draft, so that nothing is visible before all files are there. */
async function draftRelease({ api, run, name, app, target, notes, built, prerelease }) {
  for (const release of (await api.list("/releases")).filter((entry) => entry.tag_name === name)) {
    if (!release.draft) throw new Error(`Release ${name} exists already.`);
    // Left over from a run that stopped half-way.
    await api.request(`/releases/${release.id}`, { method: "DELETE" });
  }
  run("gh", [
    "release", "create", name, ...built.files, "--repo", api.repository, "--draft", "--title", releaseTitle(app),
    "--notes-file", notes.file, "--target", target, ...(prerelease ? ["--prerelease"] : []),
  ]);
}

async function publishDraft({ api, run, name, prerelease }) {
  const releases = await api.list("/releases");
  const newer = releases.some((entry) => isStableRelease(entry) && compareTags(entry.tag_name, name.split("-")[0]) > 0);
  run("gh", ["release", "edit", name, "--repo", api.repository, "--draft=false", `--latest=${!prerelease && !newer}`]);
  return `https://github.com/${api.repository}/releases/tag/${name}`;
}

/** Closes the failure issues this success makes obsolete. A test never closes a real one. */
export async function closeIssues({ api, tag, test, url }) {
  const obsolete = failureIssues(await ownIssues(api)).filter(
    (issue) => issue.state === "open" && (!test || issue.test) && compareTags(issue.tag, tag) <= 0,
  );
  for (const issue of obsolete) {
    await api.request(`/issues/${issue.number}/comments`, { method: "POST", body: { body: `Gelungen: ${url}` } });
    await api.request(`/issues/${issue.number}`, { method: "PATCH", body: { state: "closed", state_reason: "completed" } });
  }
  return obsolete.map((issue) => issue.number);
}

export async function publish({ api, env, root, run }) {
  const { TAG: tag, COMMIT: commit, APP_VERSION: app, MAIN: main, MODE: mode } = env;
  const built = builtZip(env.ARTIFACT_DIR, app, tag);
  applyUpdate(root, { tag, commit, app, servers: JSON.parse(env.SERVERS_JSON) });
  const note = mode === "release" ? "" : "Testlauf, nicht zum Benutzen gedacht.";
  const notes = notesFile(root, api.repository, tag, built, note);
  const diff = run("git", ["diff", "--stat", "--", "upstream.json", "package.json", "package-lock.json", "test/servers.json"]);

  if (mode === "dry-run") {
    return {
      summary: `## Probelauf: nichts wurde geändert\n\nTitel: ${releaseTitle(app)}\n\nÄnderung auf main wäre:\n\n~~~~\n${diff}~~~~\n\nBeschreibung:\n\n${notes.text}`,
    };
  }
  if (mode === "test-release") {
    const name = `v${app}-test.${env.RUN_NUMBER}`;
    await draftRelease({ api, run, name, app, target: main, notes, built, prerelease: true });
    const url = await publishDraft({ api, run, name, prerelease: true });
    const closed = await closeIssues({ api, tag, test: true, url });
    return { summary: `## Testrelease ${name}\n\n${url}\n\nGeschlossene Test-Issues: ${closed.join(", ") || "keine"}` };
  }

  const name = `v${app}`;
  const moved = () => run("git", ["ls-remote", "origin", "refs/heads/main"]).split(/\s/)[0] !== main;
  const superseded = {
    superseded: true,
    summary: "## Nichts veröffentlicht\n\nmain hat sich während des Laufs geändert. Die Prüfungen galten dem alten Stand. Der nächste Lauf baut neu.",
  };
  if (moved()) return superseded;
  run("git", ["add", "upstream.json", "package.json", "package-lock.json", "test/servers.json"]);
  run("git", [
    "-c", `user.name=${BOT}`, "-c", `user.email=${BOT_EMAIL}`, "commit", "-m", `Release ${app} with T3 Code ${tag}`,
  ]);
  run("git", ["tag", name]);
  await draftRelease({ api, run, name, app, target: main, notes, built });
  try {
    // Both or neither, and never forced: a main that moved in the meantime rejects the push.
    run("git", ["push", "--atomic", "origin", "HEAD:refs/heads/main", `refs/tags/${name}`]);
  } catch (error) {
    for (const release of (await api.list("/releases")).filter((entry) => entry.tag_name === name && entry.draft)) {
      await api.request(`/releases/${release.id}`, { method: "DELETE" });
    }
    if (moved()) return superseded;
    throw error;
  }
  const url = await publishDraft({ api, run, name });
  const closed = await closeIssues({ api, tag, test: false, url });
  return { summary: `## ${releaseTitle(app)} veröffentlicht\n\n${url}\n\nGeschlossene Issues: ${closed.join(", ") || "keine"}` };
}

export async function publishTag({ api, env, root, run }) {
  const { tag: name, app, prerelease } = releaseTag(env.RELEASE_TAG);
  const t3 = readJson(root, "upstream.json").tag;
  const built = builtZip(env.ARTIFACT_DIR, app, t3);
  const existing = run("git", ["ls-remote", "origin", `refs/tags/${name}`, `refs/tags/${name}^{}`]).trim();
  if (existing && !existing.split("\n").some((line) => line.startsWith(env.MAIN))) {
    throw new Error(`Tag ${name} exists and points at another commit.`);
  }
  await draftRelease({ api, run, name, app, target: env.MAIN, notes: notesFile(root, api.repository, t3, built), built, prerelease });
  const url = await publishDraft({ api, run, name, prerelease });
  if (!prerelease) await closeIssues({ api, tag: t3, test: false, url });
  return { summary: `## ${releaseTitle(app)}\n\n${url}` };
}

/** One issue per T3 Code release: opened once, later only its text is brought up to date. */
export async function report({ api, env }) {
  const { TAG: tag, MAIN: main, RUN_ID: runId } = env;
  const test = env.TEST === "true";
  const jobs = await api.list(`/actions/runs/${runId}/jobs?filter=latest`, { key: "jobs" });
  const failed = [];
  for (const job of jobs.filter((entry) => ["failure", "timed_out", "cancelled"].includes(entry.conclusion))) {
    const log = await api.request(`/actions/jobs/${job.id}/logs`, { text: true, allow: [404, 410] });
    failed.push({
      name: job.name,
      steps: (job.steps ?? []).filter((step) => step.conclusion === "failure").map((step) => step.name),
      excerpt: log ? logExcerpt(log) : "",
    });
  }
  const issue = failureIssue({ tag, main, test, runUrl: `https://github.com/${api.repository}/actions/runs/${runId}`, jobs: failed });
  const existing = failureIssues(await ownIssues(api)).find((entry) => entry.tag === tag && entry.test === test);
  if (!existing) {
    const created = await api.request("/issues", { method: "POST", body: issue });
    return { summary: `Issue ${created.number} angelegt.` };
  }
  // Editing notifies nobody. Only a closed issue is opened again, because the release fails once more.
  await api.request(`/issues/${existing.number}`, { method: "PATCH", body: { ...issue, state: "open" } });
  return { summary: `Issue ${existing.number} gab es schon: Text erneuert, kein zweites.` };
}

function commitOf(repository, tag) {
  const refs = execFileSync("git", ["ls-remote", repository, `refs/tags/${tag}`, `refs/tags/${tag}^{}`], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => line.split("\t"));
  // An annotated tag lists the commit behind it with ^{}.
  const commit = (refs.find(([, ref]) => ref.endsWith("^{}")) ?? refs[0])?.[0];
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) throw new Error(`No commit for ${tag}.`);
  return commit;
}

async function main(command) {
  const env = process.env;
  const root = new URL("..", import.meta.url).pathname;
  const run = (file, args) => execFileSync(file, args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const api = github({ repository: env.GITHUB_REPOSITORY, token: env.GH_TOKEN });
  const output = (values) => {
    for (const [name, value] of Object.entries(values)) {
      console.log(`${name}=${value}`);
      if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`);
    }
  };
  const summarize = ({ summary, superseded }) => {
    if (superseded) console.log("::warning::main changed during the run, nothing was published.");
    console.log(summary);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  };

  if (command === "plan") {
    const result = await plan({ api, env, root, commitOf });
    output(result);
    summarize({ summary: `${result.build ? `Baut ${result.tag}` : "Baut nichts"}: ${result.reason}` });
  } else if (command === "release-plan") {
    const release = releaseTag(env.RELEASE_TAG);
    if (!release.prerelease && env.REF_TYPE !== "tag" && env.REF !== "refs/heads/main") {
      throw new Error("A stable release by hand starts from a tag or from main.");
    }
    output({ "app-version": release.app });
  } else if (command === "publish") summarize(await publish({ api, env, root, run }));
  else if (command === "publish-tag") summarize(await publishTag({ api, env, root, run }));
  else if (command === "report") summarize(await report({ api, env }));
  else throw new Error("Usage: node scripts/update.mjs plan | release-plan | publish | publish-tag | report");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv[2]);
