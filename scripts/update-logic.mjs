// Decisions of the update and release workflows. No I/O here, so that test/unit can check all of it.
import { redact } from "./redact.mjs";

export const BOT = "github-actions[bot]";
export const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";

const STABLE = /^v(\d+)\.(\d+)\.(\d+)$/;
/** [major, minor, patch] of "v1.2.3", otherwise nothing: nightlies and other suffixes are no stable release. */
export const stableParts = (tag) => STABLE.exec(tag ?? "")?.slice(1).map(Number);

export function compareTags(a, b) {
  const [x, y] = [stableParts(a), stableParts(b)];
  if (!x || !y) throw new Error(`Not a stable release tag: ${x ? b : a}`);
  return Math.sign(x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
}

export const isStableRelease = (release) =>
  !release.draft && !release.prerelease && Boolean(stableParts(release.tag_name));

/** The numerically highest stable release of a list as GitHub returns it. */
export const latestStable = (releases) =>
  releases.filter(isStableRelease).map((release) => release.tag_name).sort(compareTags).at(-1);

/** The next patch version above package.json and every stable release of ours, skipping tags that exist. */
export function nextAppVersion(current, tags) {
  const parse = (version) => stableParts(`v${version.replace(/^v/, "")}`);
  if (!parse(current)) throw new Error(`Not an app version: ${current}`);
  const known = [`v${current}`, ...tags.filter(stableParts)].sort(compareTags);
  let [major, minor, patch] = parse(known.at(-1));
  if (++patch > 99) [minor, patch] = [minor + 1, 0];
  return `${major}.${minor}.${patch}`;
}

const MARKER = /<!-- agent-remote-update tag=(v\d+\.\d+\.\d+) main=([0-9a-f]{40}) test=([01]) -->/;
export const marker = ({ tag, main, test }) => `<!-- agent-remote-update tag=${tag} main=${main} test=${test ? 1 : 0} -->`;

/**
 * Our failure issues among a list of issues. Anyone can open an issue in a public repository and copy a marker into it,
 * so only those the workflow itself opened count.
 */
export const failureIssues = (issues) =>
  issues.flatMap((issue) => {
    const match = !issue.pull_request && issue.user?.login === BOT && MARKER.exec(issue.body ?? "");
    return match ? [{ number: issue.number, state: issue.state, tag: match[1], main: match[2], test: match[3] === "1" }] : [];
  });

/** Whether to build, and which release. */
export function decide({ pinned, latest, requested, force, injectFailure, main, issues }) {
  const tag = requested || latest;
  if (!tag) return { build: false, reason: "no stable release found" };
  const order = compareTags(tag, pinned);
  if (order < 0) return { build: false, tag, reason: `${tag} is older than ${pinned}; never going back` };
  if (injectFailure) return { build: true, tag, reason: "test with an injected failure" };
  if (force) return { build: true, tag, reason: "forced" };
  if (order === 0) return { build: false, tag, reason: `up to date with ${pinned}` };
  const failed = failureIssues(issues).find((issue) => !issue.test && issue.tag === tag && issue.main === main);
  if (failed) return { build: false, tag, reason: `already failed on this commit of main, see issue ${failed.number}` };
  return { build: true, tag, reason: `${tag} is newer than ${pinned}` };
}

/** What a manual or scheduled run is allowed to write. */
export function runMode({ event, mode, injectFailure, ref }) {
  const result = event === "schedule" ? "release" : mode || "dry-run";
  if (!["dry-run", "test-release", "release"].includes(result)) throw new Error(`Unknown mode: ${result}`);
  if (result === "release" && !injectFailure && ref !== "refs/heads/main") {
    throw new Error("A real release can only be made from main.");
  }
  const test = result !== "release" || Boolean(injectFailure);
  // A dry run stays silent, except for the failure that was asked for.
  return { mode: result, test, report: result !== "dry-run" || Boolean(injectFailure) };
}

/** SHA-256 per platform of the server downloads of a release, for test/servers.json. */
export function serverDigests(release) {
  const version = release.tag_name.replace(/^v/, "");
  const names = { "linux-x64": `t3-${version}-linux-x64.tar.gz`, "darwin-x64": `T3-Code-${version}-x64.zip` };
  return Object.fromEntries(
    Object.entries(names).map(([platform, name]) => {
      const digest = release.assets?.find((asset) => asset.name === name)?.digest;
      const hex = /^sha256:([0-9a-f]{64})$/.exec(digest ?? "")?.[1];
      if (!hex) throw new Error(`Release ${release.tag_name} has no SHA-256 for ${name}.`);
      return [platform, hex];
    }),
  );
}

/** The last lines of a job log up to the step that failed, without setup noise, secrets or references to other repos. */
export function logExcerpt(log, limit = 30) {
  const lines = [];
  let group = false;
  for (const raw of log.split("\n")) {
    const line = raw.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /, "").replace(/\x1b\[[0-9;]*m/g, "").trimEnd();
    if (line.startsWith("##[group]")) group = true;
    else if (line.startsWith("##[endgroup]")) group = false;
    else if (!group && line) lines.push(line.replace(/^##\[(error|warning)\]/, "$1: "));
  }
  // What comes after the failed command is clean-up. Actions without a command only leave an "error:" line.
  let end = lines.findIndex((line) => line.startsWith("error: Process completed"));
  if (end < 0) end = lines.findLastIndex((line) => line.startsWith("error: "));
  if (end < 0) end = lines.length - 1;
  return redact(lines.slice(Math.max(0, end + 1 - limit), end + 1).join("\n"))
    .replace(/https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(issues|pull)\/\d+/g, "[link removed]")
    .replace(/\b[\w.-]+\/[\w.-]+#\d+/g, "[reference removed]")
    .replace(/~{3,}/g, "~~")
    .split("\n")
    .map((line) => line.slice(0, 300))
    .join("\n");
}

export function failureIssue({ tag, main, test, planned = true, runUrl, jobs }) {
  const failed = jobs.map(({ name, steps, excerpt }) =>
    [`### ${name}`, `Schritt: ${steps.join(", ") || "unbekannt"}`, "", "~~~~text", excerpt || "(kein Log)", "~~~~"].join("\n"),
  );
  return {
    title: `${test ? "[Test] " : ""}${planned ? `Update auf T3 Code ${tag}` : "Suche nach einer neuen T3-Version"} fehlgeschlagen`,
    body: [
      marker({ tag, main, test }),
      test ? "Dieser Fehler stammt aus einem Testlauf.\n" : "",
      planned
        ? `Das Update auf T3 Code ${tag} ist nicht durchgelaufen. Commit auf main: ${main.slice(0, 12)}.`
        : `Der Workflow kam nicht bis zum Bauen. Zuletzt ging es um T3 Code ${tag}.`,
      "",
      `[Lauf mit dem vollständigen Log](${runUrl})`,
      "",
      ...failed,
      "",
      planned
        ? "Der Workflow baut diese Version erst wieder, wenn sich main ändert. Gelingt es, wird dieses Issue geschlossen."
        : "Der Workflow versucht es jeden Tag wieder. Nach dem nächsten gelungenen Update schließt er dieses Issue.",
      "Von Hand neu starten: `gh workflow run update.yml -f mode=release -f force=true`.",
    ].join("\n"),
  };
}

/** Version, kind and tag of a release made by hand: v0.2.0, or v0.2.0-test.1 as a prerelease. */
export function releaseTag(tag) {
  const match = /^v((?:0|[1-9]\d?)\.(?:0|[1-9]\d?)\.(?:0|[1-9]\d?))(-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/.exec(tag ?? "");
  if (!match) throw new Error(`Not a release tag such as v0.2.0 or v0.2.0-test.1: "${tag ?? ""}"`);
  return { tag, app: match[1], prerelease: Boolean(match[2]) };
}
