// The workflow steps against a simulated GitHub API and simulated git and gh. Nothing leaves this machine.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { github } from "../../scripts/github.mjs";
import { applyUpdate, plan, publish, publishTag, report } from "../../scripts/update.mjs";
import { BOT, marker } from "../../scripts/update-logic.mjs";
import { versions } from "../../scripts/version.mjs";

const REPO = "example/agent-remote-mac";
const MAIN = "a".repeat(40);
const COMMIT = "d".repeat(40);
const ZEROS = "0".repeat(40);

/** routes: "METHOD owner/repo/path" without query → answer. Every write is recorded. */
function fake(routes) {
  const writes = [];
  const fetch = async (url, { method, body }) => {
    const key = `${method} ${new URL(url).pathname.replace("/repos/", "")}`;
    if (method !== "GET") writes.push({ key, body: body && JSON.parse(body) });
    const page = Number(new URL(url).searchParams.get("page") ?? 1);
    let answer = typeof routes[key] === "function" ? routes[key]() : routes[key];
    if (Number.isInteger(answer)) return new Response("", { status: answer });
    if (answer === undefined && method === "GET") return new Response("", { status: 404 });
    if (Array.isArray(answer) && page > 1) answer = [];
    if (typeof answer === "string") return new Response(answer);
    if (method === "DELETE") return new Response(null, { status: 204 });
    return Response.json(answer ?? { number: 99 });
  };
  return { api: github({ repository: REPO, fetch, waitMs: 1 }), writes };
}

/** A made-up checkout of this repository and a built ZIP. */
function checkout(t, app = "0.1.1", tag = "v0.1.18") {
  const root = mkdtempSync(join(tmpdir(), "update-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, value) => writeFileSync(join(root, file), typeof value === "string" ? value : JSON.stringify(value));
  write("upstream.json", { repository: "https://example.invalid/t3", tag: "v0.1.17", commit: "7".repeat(40) });
  write("package.json", { version: "0.1.0", devDependencies: { electron: "32.3.3" } });
  write("package-lock.json", { version: "0.1.0", packages: { "": { version: "0.1.0" } } });
  mkdirSync(join(root, "test"));
  write("test/servers.json", { "0.1.17": { "linux-x64": "1" } });
  const { zip } = versions(app, tag);
  write(zip, "not really a zip");
  write(`${zip}.sha256`, `${createHash("sha256").update("not really a zip").digest("hex")}  ${zip}\n`);
  return root;
}

const releaseOf = (tag, extra = {}) => ({
  tag_name: tag, draft: false, prerelease: false,
  assets: [
    { name: `t3-${tag.slice(1)}-linux-x64.tar.gz`, digest: `sha256:${"1".repeat(64)}` },
    { name: `T3-Code-${tag.slice(1)}-x64.zip`, digest: `sha256:${"2".repeat(64)}` },
  ],
  ...extra,
});
const upstreamRoutes = (latest, issues = []) => ({
  "GET pingdotgg/t3code/releases/latest": releaseOf(latest),
  "GET pingdotgg/t3code/releases": [releaseOf("v0.1.19-nightly.1", { prerelease: true }), releaseOf(latest)],
  [`GET pingdotgg/t3code/releases/tags/${latest}`]: releaseOf(latest),
  [`GET ${REPO}/issues`]: issues,
  [`GET ${REPO}/releases`]: [{ tag_name: "v0.1.3", draft: false, prerelease: false }],
  [`GET ${REPO}/tags`]: [{ name: "v0.1.4" }],
});
const schedule = { EVENT: "schedule", REF: "refs/heads/main", MAIN };
const commitOf = () => COMMIT;

test("plan: a new stable release is built with the next free version", async (t) => {
  const { api, writes } = fake(upstreamRoutes("v0.1.18"));
  const result = await plan({ api, env: schedule, root: checkout(t), commitOf });
  assert.equal(result.build, true);
  assert.equal(result.tag, "v0.1.18");
  assert.equal(result.commit, COMMIT);
  assert.equal(result["build-commit"], COMMIT);
  assert.equal(result["app-version"], "0.1.5");
  assert.equal(JSON.parse(result.servers)["darwin-x64"], "2".repeat(64));
  assert.deepEqual(writes, []);
});

test("plan: nothing new, or already failed on this main", async (t) => {
  const root = checkout(t);
  assert.equal((await plan({ api: fake(upstreamRoutes("v0.1.17")).api, env: schedule, root, commitOf })).build, false);
  const issues = [{ number: 3, state: "open", user: { login: BOT }, body: marker({ tag: "v0.1.18", main: MAIN }) }];
  assert.equal((await plan({ api: fake(upstreamRoutes("v0.1.18", issues)).api, env: schedule, root, commitOf })).build, false);
});

test("plan: force keeps the pinned commit; an injected failure builds a wrong one", async (t) => {
  const root = checkout(t);
  const env = { ...schedule, EVENT: "workflow_dispatch", MODE: "test-release" };
  const forced = await plan({ api: fake(upstreamRoutes("v0.1.17")).api, env: { ...env, FORCE: "true" }, root, commitOf });
  assert.equal(forced.commit, "7".repeat(40));
  const broken = await plan({ api: fake(upstreamRoutes("v0.1.17")).api, env: { ...env, INJECT_FAILURE: "true" }, root, commitOf });
  assert.equal(broken["build-commit"], ZEROS);
  assert.equal(broken.test, true);
  await assert.rejects(plan({ api: fake(upstreamRoutes("v0.1.17")).api, env: { ...env, TAG: "v0.1.18-nightly.1" }, root, commitOf }), /stable/);
});

test("plan: what the report needs is out before anything can fail", async (t) => {
  const early = async (routes) => {
    const known = {};
    await assert.rejects(plan({ api: fake(routes).api, env: schedule, root: checkout(t), commitOf, early: (values) => Object.assign(known, values) }));
    return known;
  };
  const renamed = { ...upstreamRoutes("v0.1.18"), "GET pingdotgg/t3code/releases/tags/v0.1.18": releaseOf("v0.1.18", { assets: [] }) };
  assert.deepEqual(await early(renamed), { main: MAIN, mode: "release", test: false, report: true, tag: "v0.1.18" });
  assert.deepEqual(await early({ "GET pingdotgg/t3code/releases/latest": 502 }), { main: MAIN, mode: "release", test: false, report: true });
});

test("GitHub is asked again after a hiccup, but nothing is written twice", async () => {
  let asked = 0;
  const { api, writes } = fake({ [`GET ${REPO}/tags`]: () => (++asked < 3 ? 502 : [{ name: "v0.1.4" }]), [`POST ${REPO}/issues`]: 502 });
  assert.equal((await api.list("/tags")).length, 1);
  assert.equal(asked, 3);
  await assert.rejects(api.request("/issues", { method: "POST", body: {} }), /502/);
  assert.equal(writes.length, 1);
});

/** Records git and gh; `heads` is what the remote main answers, one per question. The local HEAD is `head`. */
function commands({ heads = [MAIN], head = "e".repeat(40), pushFails = false, editFails = 0 } = {}) {
  const log = [];
  const run = (file, args) => {
    log.push(`${file} ${args.join(" ")}`);
    if (args[0] === "ls-remote") return args[2] === "refs/heads/main" ? `${heads.length > 1 ? heads.shift() : heads[0]}\trefs/heads/main\n` : "";
    if (args.includes("push") && pushFails) throw new Error("rejected");
    if (args[0] === "rev-parse") return `${head}\n`;
    if (args[1] === "edit" && editFails-- > 0) throw new Error("HTTP 502");
    return "";
  };
  return { run, log, did: (pattern) => log.filter((line) => pattern.test(line)) };
}
const publishEnv = (root, mode) => ({
  MODE: mode, MAIN, TAG: "v0.1.18", COMMIT, APP_VERSION: "0.1.1", ARTIFACT_DIR: root, RUN_NUMBER: "12",
  SERVERS_JSON: JSON.stringify({ "linux-x64": "1".repeat(64), "darwin-x64": "2".repeat(64) }),
});
const openIssues = [
  { number: 3, state: "open", user: { login: BOT }, body: marker({ tag: "v0.1.18", main: MAIN }) },
  { number: 4, state: "open", user: { login: BOT }, body: marker({ tag: "v0.1.18", main: MAIN, test: true }) },
  { number: 5, state: "open", user: { login: BOT }, body: marker({ tag: "v0.1.19", main: MAIN }) },
];
const releaseRoutes = { [`GET ${REPO}/releases`]: [], [`GET ${REPO}/issues`]: openIssues };

test("publish: release commits, pushes without force, publishes and closes the issues", async (t) => {
  const root = checkout(t);
  const { api, writes } = fake(releaseRoutes);
  const git = commands();
  await publish({ api, env: publishEnv(root, "release"), root, run: git.run });
  const json = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
  assert.equal(json("upstream.json").commit, COMMIT);
  assert.equal(json("package.json").version, "0.1.1");
  assert.equal(json("package-lock.json").packages[""].version, "0.1.1");
  assert.deepEqual(Object.keys(json("test/servers.json")), ["0.1.18", "0.1.17"]);
  assert.equal(git.did(/github-actions\[bot\]@users\.noreply\.github\.com commit -m Release 0\.1\.1 with T3 Code v0\.1\.18/).length, 1);
  const order = ["gh release create v0.1.1", "git push --atomic origin HEAD:refs/heads/main refs/tags/v0.1.1", "gh release edit v0.1.1"]
    .map((start) => git.log.findIndex((line) => line.startsWith(start)));
  assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], git.log.join("\n"));
  assert.match(git.log[order[0]], /--draft --title Agent Remote 0\.1\.1 /);
  assert.match(git.log[order[2]], /--latest=true/);
  assert.deepEqual(git.did(/--force| -f /), []);
  assert.deepEqual(writes.filter((w) => w.key.startsWith("PATCH")).map((w) => w.key), [`PATCH ${REPO}/issues/3`, `PATCH ${REPO}/issues/4`]);
});

test("an update tests the four newest servers only", (t) => {
  const root = checkout(t);
  for (let patch = 18; patch <= 22; patch++) applyUpdate(root, { tag: `v0.1.${patch}`, commit: COMMIT, app: "0.1.1", servers: { "linux-x64": "1" } });
  const versions = () => Object.keys(JSON.parse(readFileSync(join(root, "test/servers.json"), "utf8")));
  assert.deepEqual(versions(), ["0.1.22", "0.1.21", "0.1.20", "0.1.19"]);
  applyUpdate(root, { tag: "v0.1.22", commit: COMMIT, app: "0.1.2", servers: { "linux-x64": "1" } });
  assert.equal(versions().length, 4);
});

test("publish: nothing when main moved, before or during the push", async (t) => {
  for (const options of [{ heads: [COMMIT] }, { heads: [MAIN, COMMIT], pushFails: true }]) {
    const root = checkout(t);
    const git = commands(options);
    const result = await publish({ api: fake(releaseRoutes).api, env: publishEnv(root, "release"), root, run: git.run });
    assert.equal(result.superseded, true);
    assert.deepEqual(git.did(/release edit/), []);
  }
  const root = checkout(t);
  await assert.rejects(
    publish({ api: fake(releaseRoutes).api, env: publishEnv(root, "release"), root, run: commands({ pushFails: true }).run }),
    /rejected/,
  );
});

test("publish: a release whose push arrived comes out, whatever stumbles after that", async (t) => {
  const pushed = "e".repeat(40);
  const draft = { id: 7, tag_name: "v0.1.1", draft: true };
  let created = false;
  const { api, writes } = fake({ [`GET ${REPO}/releases`]: () => (created ? [draft] : []), [`GET ${REPO}/issues`]: 502 });
  const git = commands({ heads: [MAIN, pushed], head: pushed, pushFails: true, editFails: 2 });
  const run = (file, args) => ((created ||= args[1] === "create"), git.run(file, args));
  const root = checkout(t);
  const { summary } = await publish({ api, env: publishEnv(root, "release"), root, run, waitMs: 1 });
  assert.match(summary, /0\.1\.1 veröffentlicht[^]*von Hand schließen/);
  assert.equal(git.did(/release edit/).length, 3);
  assert.deepEqual(writes, []);
});

test("publish: a test release is a prerelease and leaves main alone", async (t) => {
  const root = checkout(t);
  const { api, writes } = fake(releaseRoutes);
  const git = commands();
  await publish({ api, env: publishEnv(root, "test-release"), root, run: git.run });
  assert.deepEqual(git.did(/push|commit|git tag/), []);
  assert.match(git.did(/release create/)[0], /v0\.1\.1-test\.12 .*--prerelease/);
  assert.match(git.did(/release edit/)[0], /--latest=false/);
  assert.deepEqual(writes.filter((w) => w.key.startsWith("PATCH")).map((w) => w.key), [`PATCH ${REPO}/issues/4`]);
});

test("publish: a dry run writes nothing", async (t) => {
  const root = checkout(t);
  const { api, writes } = fake({});
  const git = commands();
  const { summary } = await publish({ api, env: publishEnv(root, "dry-run"), root, run: git.run });
  assert.match(summary, /Unofficial port of T3 Code/);
  assert.deepEqual(writes, []);
  assert.deepEqual(git.log.filter((line) => !line.startsWith("git diff")), []);
});

test("publish: a ZIP that does not match its checksum is refused", async (t) => {
  const root = checkout(t);
  writeFileSync(join(root, versions("0.1.1", "v0.1.18").zip), "something else");
  await assert.rejects(publish({ api: fake({}).api, env: publishEnv(root, "dry-run"), root, run: commands().run }), /sha256/);
});

test("release by hand: prerelease for a suffix, never over a published one", async (t) => {
  const root = checkout(t, "0.1.0", "v0.1.17");
  const git = commands();
  const env = { RELEASE_TAG: "v0.1.0-test.1", MAIN, ARTIFACT_DIR: root };
  await publishTag({ api: fake(releaseRoutes).api, env, root, run: git.run });
  assert.match(git.did(/release create/)[0], /v0\.1\.0-test\.1 .*--prerelease/);
  const taken = fake({ [`GET ${REPO}/releases`]: [{ id: 1, tag_name: "v0.1.0-test.1", draft: false }] });
  await assert.rejects(publishTag({ api: taken.api, env, root, run: git.run }), /exists already/);
});

const failedRun = (issues) => ({
  [`GET ${REPO}/actions/runs/5/jobs`]: {
    jobs: [
      { id: 1, name: "build / Build", conclusion: "failure", steps: [{ name: "npm test", conclusion: "failure" }] },
      { id: 2, name: "plan", conclusion: "success", steps: [] },
    ],
  },
  [`GET ${REPO}/actions/jobs/1/logs`]: "##[error]Process completed with exit code 1.",
  [`GET ${REPO}/issues`]: issues,
});
const reportEnv = { TAG: "v0.1.18", MAIN, RUN_ID: "5", TEST: "false", PLAN: "success" };
test("report: one issue per release, never a second one or a comment", async () => {
  const first = fake(failedRun([]));
  await report({ api: first.api, env: reportEnv });
  assert.deepEqual(first.writes.map((w) => w.key), [`POST ${REPO}/issues`]);
  assert.match(first.writes[0].body.body, /npm test/);

  const existing = { number: 3, state: "open", user: { login: BOT }, body: marker({ tag: "v0.1.18", main: COMMIT }) };
  const again = fake(failedRun([existing]));
  await report({ api: again.api, env: reportEnv });
  assert.deepEqual(again.writes.map((w) => w.key), [`PATCH ${REPO}/issues/3`]);
  assert.ok(again.writes[0].body.body.includes(marker({ tag: "v0.1.18", main: MAIN })));
});

test("report: a search that failed is reported too, and is tried again the next day", async (t) => {
  const root = checkout(t);
  for (const [tag, named] of [["v0.1.18", "v0.1.18"], ["", "v0.1.17"]]) {
    const { api, writes } = fake(failedRun([]));
    await report({ api, env: { ...reportEnv, TAG: tag, PLAN: "failure" }, root });
    const { title, body } = writes[0].body;
    assert.equal(title, "Suche nach einer neuen T3-Version fehlgeschlagen");
    assert.ok(body.includes(marker({ tag: named, main: ZEROS })), body);
    const issue = { number: 3, state: "open", user: { login: BOT }, body };
    assert.equal((await plan({ api: fake(upstreamRoutes("v0.1.18", [issue])).api, env: schedule, root, commitOf })).build, true);
  }
});
