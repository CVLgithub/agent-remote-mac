// Frame for the tests that cover one topic each. They take the same settings as run.mjs (APP, SERVERS, OUT)
// and run on their own: every file starts what it needs and leaves nothing behind. Invented data only.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { redact } from "../../scripts/redact.mjs";
import { failurePicture, startApp } from "./app.mjs";
import { startServer, until } from "./server.mjs";

const LIMIT_MS = 150_000;

export async function scenario(run) {
  const name = basename(process.argv[1], ".mjs");
  const command = JSON.parse(process.env.APP);
  // The newest server is enough here; run.mjs covers the older ones.
  const [spec] = JSON.parse(process.env.SERVERS);
  const out = resolve(process.env.OUT ?? "screenshots");
  mkdirSync(out, { recursive: true });
  const root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), `agent-remote-${name}-`));
  const started = Date.now();
  const log = (message) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s  ${message}`);
  const cleanups = [];
  const apps = new Set();
  let failure;
  /** Also stops what is still starting when the test ends. */
  const stopLater = (starting) => {
    cleanups.push(() => starting.then((started) => started.stop(), () => undefined));
    return starting;
  };
  const context = {
    root, out, log,
    /** Whether the app lets a test into its main process. The packaged one does not. */
    bare: command.length > 1,
    /** Runs when the test ends, also after a failure. */
    defer: (cleanup) => void cleanups.push(cleanup),
    step: async (title, body) => {
      await body();
      log(`ok  ${title}`);
    },
    openApp: async (options = {}) => {
      const app = await stopLater(startApp({ command, root, ...options }));
      app.page.setDefaultTimeout(10_000);
      apps.add(app);
      const stop = app.stop;
      app.stop = async (...args) => {
        apps.delete(app);
        await stop(...args);
      };
      return app;
    },
    openServer: async (label) => {
      const server = await stopLater(startServer({ command: spec.command, commandEnv: spec.env, root, name: "server" }));
      await server.cli("environment", "name", label);
      server.name = label;
      return server;
    },
  };
  const cleanUp = async () => {
    await Promise.allSettled(cleanups.map((cleanup) => cleanup()));
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  // Whoever stops the test, for example a time limit, must not leave servers behind.
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void cleanUp().finally(() => process.exit(1)));
  let timer;
  const limit = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${name} took too long.`)), LIMIT_MS)));
  try {
    await Promise.race([run(context), limit]);
  } catch (error) {
    failure = error;
    console.error(redact(String(error.stack)));
    for (const [index, app] of [...apps].entries()) {
      console.error(redact(`The app ${app.exited() ? "ended" : "still runs"}. Its last output:\n${app.output().slice(-3_000)}`));
      await failurePicture(app.page, join(out, `${name}-failure-${index}.png`));
      writeFileSync(join(out, `${name}-failure-${index}.txt`), redact(`${error.stack}\n\n${app.problems.join("\n")}\n`));
    }
  } finally {
    clearTimeout(timer);
    await cleanUp();
  }
  log(failure ? "FAILED" : "all good");
  process.exit(failure ? 1 : 0);
}

/** The pairing link a server hands out, as if it was reached at `origin`. */
export async function pairingLink(server, origin = server.origin) {
  const link = (await server.cli("pair")).match(/https?:\/\/\S*pair\S*/)[0];
  return link.replace(server.origin, origin);
}

export const openSettings = (page, name) => page.evaluate((hash) => void (location.hash = hash), `#/settings/${name}`);

/** Settings > Environments > Add environment. Returns the dialog; it closes by itself when pairing worked. */
export async function addComputer(page, link) {
  await openSettings(page, "connections");
  await page.getByRole("button", { name: "Add environment" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add Environment" });
  await dialog.locator("input").first().fill(link);
  await dialog.getByRole("button", { name: "Add environment" }).click();
  return dialog;
}

export async function pair(page, server, origin) {
  const dialog = await addComputer(page, await pairingLink(server, origin));
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("dialog").getByText(server.name).first().waitFor();
}

/** Clicks a thread in the sidebar until it is open, for the reasons given at openThread in run.mjs. */
export async function showThread(page, title) {
  const row = page.getByText(title, { exact: true }).first();
  const heading = page.getByRole("main").getByText(title, { exact: true }).first();
  await row.waitFor({ timeout: 25_000 });
  await until(`${title} to open`, async () => {
    await row.click({ noWaitAfter: true, timeout: 4_000 });
    await heading.waitFor({ timeout: 3_000 });
    await page.waitForTimeout(300);
    return heading.isVisible();
  }, 30_000);
}
