// The decisions of the update and release workflows, with invented releases and issues.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DISCLAIMER, releaseNotes, releaseTitle } from "../../scripts/release-text.mjs";
import {
  BOT, compareTags, decide, failureIssue, failureIssues, latestStable, logExcerpt, marker, nextAppVersion, releaseTag,
  runMode, serverDigests,
} from "../../scripts/update-logic.mjs";

const release = (tag_name, extra = {}) => ({ tag_name, draft: false, prerelease: false, ...extra });
const MAIN = "a".repeat(40);
const OTHER = "b".repeat(40);
const issue = (values, extra = {}) => ({
  number: 7, state: "open", user: { login: BOT }, body: `${marker({ main: MAIN, test: false, ...values })}\nText`, ...extra,
});
const base = { pinned: "v0.1.17", latest: "v0.1.18", main: MAIN, issues: [] };

test("only stable releases count, compared as numbers", () => {
  const releases = [
    release("v0.1.9"), release("v0.1.18"), release("v0.1.100", { draft: true }), release("v0.2.0", { prerelease: true }),
    release("v0.3.0-nightly.20261225.1"), release("desktop-v9.9.9"),
  ];
  assert.equal(latestStable(releases), "v0.1.18");
  assert.equal(latestStable([release("v0.10.0"), release("v0.9.9")]), "v0.10.0");
  assert.equal(compareTags("v1.0.0", "v0.99.99"), 1);
  assert.equal(latestStable([]), undefined);
});

test("a new release is built, an old or the same one is not", () => {
  assert.equal(decide(base).build, true);
  assert.equal(decide({ ...base, latest: "v0.1.17" }).build, false);
  assert.equal(decide({ ...base, latest: "v0.1.16" }).build, false);
  assert.equal(decide({ ...base, latest: undefined }).build, false);
  assert.equal(decide({ ...base, latest: "v0.1.17", force: true }).build, true);
  assert.equal(decide({ ...base, latest: "v0.1.17", injectFailure: true }).build, true);
});

test("never goes back, not even when forced or asked for by tag", () => {
  for (const extra of [{}, { force: true }, { injectFailure: true }]) {
    assert.equal(decide({ ...base, requested: "v0.1.16", ...extra }).build, false);
  }
});

test("a release that failed is only built again after main changed", () => {
  const issues = [issue({ tag: "v0.1.18" })];
  assert.deepEqual(decide({ ...base, issues }).build, false);
  assert.match(decide({ ...base, issues }).reason, /issue 7/);
  assert.equal(decide({ ...base, issues: [issue({ tag: "v0.1.18" }, { state: "closed" })] }).build, false);
  assert.equal(decide({ ...base, issues, main: OTHER }).build, true);
  assert.equal(decide({ ...base, issues, latest: "v0.1.19" }).build, true);
  assert.equal(decide({ ...base, issues, force: true }).build, true);
  assert.equal(decide({ ...base, issues: [issue({ tag: "v0.1.18", test: true })] }).build, true);
});

test("markers of other people's issues and of pull requests are ignored", () => {
  const forged = [
    issue({ tag: "v0.1.18" }, { user: { login: "somebody" } }),
    issue({ tag: "v0.1.18" }, { pull_request: {} }),
    { number: 1, user: { login: BOT }, body: null },
  ];
  assert.deepEqual(failureIssues(forged), []);
  assert.equal(decide({ ...base, issues: forged }).build, true);
});

test("only a release from main writes to main; manual runs default to a dry run", () => {
  const ref = "refs/heads/main";
  assert.deepEqual(runMode({ event: "schedule", ref }), { mode: "release", test: false, report: true });
  assert.deepEqual(runMode({ event: "workflow_dispatch", mode: "", ref }), { mode: "dry-run", test: true, report: false });
  assert.deepEqual(runMode({ event: "workflow_dispatch", mode: "test-release", ref: "refs/heads/x" }), { mode: "test-release", test: true, report: true });
  assert.deepEqual(runMode({ event: "workflow_dispatch", mode: "dry-run", injectFailure: true, ref }), { mode: "dry-run", test: true, report: true });
  assert.throws(() => runMode({ event: "workflow_dispatch", mode: "release", ref: "refs/heads/x" }), /main/);
  assert.throws(() => runMode({ event: "workflow_dispatch", mode: "publish", ref }), /Unknown/);
});

test("the app version goes one patch up, above every release there is", () => {
  assert.equal(nextAppVersion("0.1.0", []), "0.1.1");
  assert.equal(nextAppVersion("0.1.0", ["v0.1.3", "v0.1.2", "v0.9.0-test.1", "other"]), "0.1.4");
  assert.equal(nextAppVersion("0.2.0", ["v0.1.9"]), "0.2.1");
  assert.equal(nextAppVersion("0.1.99", []), "0.2.0");
  assert.throws(() => nextAppVersion("0.1.0-beta", []), /version/);
});

test("release tags made by hand", () => {
  assert.deepEqual(releaseTag("v0.2.0"), { tag: "v0.2.0", app: "0.2.0", prerelease: false });
  assert.deepEqual(releaseTag("v0.1.0-test.1"), { tag: "v0.1.0-test.1", app: "0.1.0", prerelease: true });
  for (const bad of ["0.2.0", "v1.2", "v1.2.100", "v1.2.3 ", "v1.2.3-", "v1.2.3;x", "", undefined]) {
    assert.throws(() => releaseTag(bad), /release tag/, String(bad));
  }
});

test("the release text starts with the disclaimer and mentions nobody", () => {
  assert.equal(
    DISCLAIMER,
    "Inoffizieller Port von T3 Code, kein offizielles T3-Projekt. Nicht mit T3 Tools, Inc. verbunden. / Unofficial port of T3 Code, not affiliated with T3 Tools, Inc.",
  );
  const text = releaseNotes({
    t3: "0.1.18", electron: "32.3.3", sha256: "c".repeat(64), zip: "Agent-Remote-0.1.1-t3-0.1.18-macos10.15-x64.zip",
    repository: "example/agent-remote-mac", note: "Testlauf.",
  });
  assert.equal(text.split("\n")[0], DISCLAIMER);
  for (const part of ["0.1.18", "32.3.3", "c".repeat(64), "t3 pair", "https://github.com/example/agent-remote-mac#rechner-koppeln"]) {
    assert.ok(text.includes(part), part);
  }
  assert.ok(!text.includes("@"));
  assert.equal(releaseTitle("0.1.1"), "Agent Remote 0.1.1");
});

test("server checksums come from the release's assets", () => {
  const asset = (name, hex) => ({ name, digest: `sha256:${hex.repeat(64)}` });
  const assets = [asset("t3-0.1.18-linux-x64.tar.gz", "1"), asset("T3-Code-0.1.18-x64.zip", "2"), asset("T3-Code-0.1.18-arm64.zip", "3")];
  assert.deepEqual(serverDigests({ tag_name: "v0.1.18", assets }), { "linux-x64": "1".repeat(64), "darwin-x64": "2".repeat(64) });
  assert.throws(() => serverDigests({ tag_name: "v0.1.18", assets: assets.slice(0, 1) }), /SHA-256/);
});

test("a log excerpt ends at the failed command and carries no secrets or references", () => {
  const stamp = "2026-12-25T10:00:00.0000000Z ";
  const log = [
    "##[group]Run npm test", "env: SECRET=1", "##[endgroup]",
    ...Array.from({ length: 50 }, (_, i) => `line ${i}`),
    "\x1b[31mpair at http://10.0.0.1:1/pair#token=abc\x1b[0m",
    "see pingdotgg/t3code#12 and https://github.com/pingdotgg/t3code/issues/12",
    "~~~~", "##[error]Process completed with exit code 1.", "Post job cleanup.",
  ].map((line) => stamp + line).join("\n");
  const excerpt = logExcerpt(log, 10);
  assert.equal(excerpt.split("\n").length, 10);
  assert.ok(excerpt.endsWith("error: Process completed with exit code 1."));
  for (const gone of ["SECRET", "abc", "t3code#12", "issues/12", "~~~~", "cleanup", "2026-12-25", "\x1b"]) {
    assert.ok(!excerpt.includes(gone), gone);
  }
});

test("the failure issue names job, step, log and run", () => {
  const { title, body } = failureIssue({
    tag: "v0.1.18", main: MAIN, test: false, runUrl: "https://github.com/example/app/actions/runs/1",
    jobs: [{ name: "build / Build", steps: ["npm test"], excerpt: "boom" }],
  });
  assert.equal(title, "Update auf T3 Code v0.1.18 fehlgeschlagen");
  for (const part of ["build / Build", "npm test", "boom", "actions/runs/1"]) assert.ok(body.includes(part), part);
  assert.deepEqual(failureIssues([{ number: 1, state: "open", user: { login: BOT }, body }]).map((i) => [i.tag, i.main, i.test]), [["v0.1.18", MAIN, false]]);
});
