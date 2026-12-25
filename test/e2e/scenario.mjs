// Frame for the tests that cover one topic each. They take the same settings as run.mjs (APP, SERVERS, OUT)
// and run on their own: every file starts what it needs and leaves nothing behind. Invented data only.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { redact } from "../../scripts/redact.mjs";
import { failurePicture, startApp } from "./app.mjs";
import { startServer, until } from "./server.mjs";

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
      const app = await startApp({ command, root, ...options });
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
      const server = await startServer({ command: spec.command, commandEnv: spec.env, root, name: "server" });
      cleanups.push(server.stop);
      await server.cli("environment", "name", label);
      server.name = label;
      return server;
    },
  };
  try {
    await run(context);
  } catch (error) {
    failure = error;
    console.error(redact(String(error.stack)));
    for (const [index, app] of [...apps].entries()) {
      await failurePicture(app.page, join(out, `${name}-failure-${index}.png`));
      writeFileSync(join(out, `${name}-failure-${index}.txt`), redact(`${error.stack}\n\n${app.problems.join("\n")}\n`));
    }
  } finally {
    await Promise.allSettled([...apps].map((app) => app.stop()));
    await Promise.allSettled(cleanups.map((cleanup) => cleanup()));
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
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

/**
 * Opens a thread from the sidebar. The UI ignores clicks for half a second after it sorted the list anew, and right
 * after a start it opens an empty draft by itself, so this clicks until the thread is there.
 */
export async function showThread(page, title) {
  const row = page.getByText(title, { exact: true }).first();
  const shown = page.getByRole("main").getByText(title, { exact: true }).first();
  await row.waitFor({ timeout: 25_000 });
  await until(`the thread ${title}`, async () => {
    await row.click({ timeout: 10_000 });
    return shown.waitFor({ timeout: 1_500 }).then(() => true, () => false);
  }, 30_000);
}
