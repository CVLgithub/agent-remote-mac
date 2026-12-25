// Starts a throwaway T3 server with its own home, data folder and port. It never sees the caller's environment,
// so it cannot reach a real server, its settings or an account.
import { execFile, execFileSync, spawn } from "node:child_process";
import { chmodSync, createWriteStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const here = import.meta.dirname;

export const freePort = (host = "127.0.0.1") =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, host, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Thrown inside `until` when waiting longer cannot help. */
export class GiveUp extends Error {}

export async function until(what, check, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      if (error instanceof GiveUp) throw error;
      last = error;
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}.${last ? ` Last error: ${last.message}` : ""}`);
}

/**
 * `command` is the server's argv prefix, for example ["/path/t3"] or, on Intel Macs, the official app run as Node.
 * `host` is the address to bind; tests of a second route pass another local address.
 */
export async function startServer({ command, commandEnv = {}, root, name, host = "127.0.0.1" }) {
  const base = mkdtempSync(join(root, `${name}-`));
  const home = join(base, "home");
  const data = join(base, "data");
  const workspace = join(base, "demo-projekt");
  for (const dir of [home, join(data, "userdata"), workspace]) mkdirSync(dir, { recursive: true });
  const env = {
    PATH: `${join(process.execPath, "..")}:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
    HOME: home, SHELL: "/bin/sh", TERM: "xterm-256color", LANG: "en_US.UTF-8", TMPDIR: base,
    T3CODE_HOME: data, T3CODE_TELEMETRY_ENABLED: "false", DO_NOT_TRACK: "1",
    PS1: "demo$ ",
    ...commandEnv,
  };

  writeFileSync(join(workspace, "README.md"), "# Demo-Projekt\n\nErfundene Daten für den Starttest.\n");
  writeFileSync(join(workspace, "gruss.js"), 'export const gruss = () => "Hallo, Welt!";\n');
  const git = (...args) => execFileSync("git", ["-C", workspace, ...args], { env, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("-c", "user.name=Demo", "-c", "user.email=demo@example.com", "commit", "-qm", "Start");

  const launcher = join(base, "fx");
  writeFileSync(launcher, `#!/bin/sh\nexec "${process.execPath}" "${join(here, "fake-agent.mjs")}" "$@"\n`);
  chmodSync(launcher, 0o755);
  writeFileSync(
    join(data, "userdata/settings.json"),
    JSON.stringify({
      providerInstances: { demo: { driver: "fx", displayName: "Demo-Agent", config: { enabled: true, binaryPath: launcher } } },
    }),
  );

  const port = await freePort(host);
  const [file, ...prefix] = command;
  const child = spawn(file, [...prefix, "serve", "--host", host, "--port", String(port), "--base-dir", data, workspace], {
    env, cwd: workspace, stdio: ["ignore", "pipe", "pipe"], detached: true,
  });
  // Kept out of the artifacts: the start banner prints a pairing link.
  const log = createWriteStream(join(base, "server.log"));
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  let exited = false;
  child.once("exit", () => (exited = true));

  const cli = async (...args) => {
    const { stdout } = await run(file, [...prefix, ...args], { env, cwd: workspace, timeout: 60_000, maxBuffer: 1 << 24 });
    return stdout;
  };
  const origin = `http://${host}:${port}`;
  const stop = async () => {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
    for (let i = 0; i < 40 && !exited; i++) await sleep(100);
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
    rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    await until(`server ${name}`, async () => {
      if (exited) throw new GiveUp(`Server ${name} exited.`);
      return (await fetch(`${origin}/.well-known/t3/environment`)).ok;
    });
  } catch (error) {
    await stop();
    throw error;
  }
  return { base, data, workspace, origin, host, port, cli, stop };
}
