// The start test: pair the app with throwaway servers and use it like a person would. Invented data only.
//   APP      JSON argv of the app, e.g. ["electron","dist/app"] or ["/path/Agent Remote.app/Contents/MacOS/Agent Remote"]
//   SERVERS  JSON list of { version, command, env? }
//   OUT      folder for the screenshots (default: screenshots)
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startApp } from "./app.mjs";
import { startServer, until } from "./server.mjs";

const command = JSON.parse(process.env.APP);
const specs = JSON.parse(process.env.SERVERS);
const out = resolve(process.env.OUT ?? "screenshots");
const NAMES = ["Rechner Nord", "Rechner Süd"];
const started = Date.now();
const log = (message) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s  ${message}`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const root = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "agent-remote-e2e-"));
const profile = join(root, "profile");
mkdirSync(profile);

let app;
const servers = [];
let failure;

/** Saves a picture and fails on the Chromium 128 bug that paints whole panels black. */
async function picture(name) {
  const data = await app.page.screenshot({ path: join(out, `${name}.png`) });
  const black = await app.page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 12) count++;
    return count / (pixels.length / 4);
  }, data.toString("base64"));
  assert.ok(black < 0.15, `${name}: ${Math.round(black * 100)} % of the window is black`);
}

const button = (name) => app.page.getByRole("button", { name }).first();
const title = (server) => `Begrüßung anpassen (${server.name})`;
const settings = (page) => app.page.evaluate((hash) => void (location.hash = hash), `#/settings/${page}`);

/**
 * Clicks a thread in the sidebar until it is open. The UI ignores clicks on a row for half a second after the list was
 * sorted anew, and right after the start it opens an empty draft by itself.
 */
async function openThread(server) {
  const heading = app.page.getByRole("main").getByText(title(server)).first();
  await until(`${title(server)} to open`, async () => {
    await app.page.getByText(title(server)).first().click({ noWaitAfter: true, timeout: 4_000 });
    await heading.waitFor({ timeout: 3_000 });
    await app.page.waitForTimeout(300);
    return heading.isVisible();
  }, 30_000);
}

async function cleanUp() {
  await Promise.all([app?.stop(), ...servers.filter(Boolean).map((server) => server.stop())]);
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
// Whoever stops the test, for example a time limit, must not leave servers behind.
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void cleanUp().finally(() => process.exit(1)));

async function step(name, run) {
  await run();
  log(`ok  ${name}`);
}

async function open(extra = {}) {
  app = await startApp({ command, root, userData: profile, ...extra });
  app.page.setDefaultTimeout(8_000);
  return app;
}

try {
  // The app and the servers start side by side.
  await Promise.all([
    open().then(() => log("app is up")),
    ...specs.map(async ({ version, command: argv, env }, index) => {
      const server = await startServer({ command: argv, commandEnv: env, root, name: `server${index}` });
      Object.assign(server, { version, name: NAMES[index] });
      servers[index] = server;
      await server.cli("environment", "name", server.name);
      await server.cli("project", "add", ".");
      await server.cli(
        "thread", "start", ".", "Bitte die Begrüßung anpassen", "--provider", "demo", "--model", "codex:demo/scripted",
        "--title", title(server), "--wait", "--json",
      );
      log(`server ${version} is up`);
    }),
  ]);

  await step("starts as a client without a local environment", async () => {
    await app.page.getByText("No computer connected").waitFor();
    assert.equal(await app.page.evaluate(() => window.desktopBridge.getLocalEnvironmentEnabled()), false);
    assert.equal(await app.page.evaluate(() => typeof window.desktopBridge.setLocalEnvironmentEnabled), "undefined");
    assert.equal(await app.page.evaluate(() => typeof window.require), "undefined");
    await picture("01-start");
  });

  for (const server of servers) {
    await step(`pairs with ${server.version}`, async () => {
      await settings("connections");
      await button("Add environment").click();
      const dialog = app.page.getByRole("dialog", { name: "Add Environment" });
      const link = (await server.cli("pair")).match(/https?:\/\/\S*pair\S*/)[0];
      await dialog.locator("input").first().fill(link);
      await dialog.getByRole("button", { name: "Add environment" }).click();
      await dialog.waitFor({ state: "hidden" }).catch(async () => {
        const text = await dialog.innerText();
        throw new Error(`Pairing failed: ${text.split("\n").filter((line) => /not|invalid|failed/i.test(line)).join(" ")}`);
      });
      await app.page.getByRole("dialog").getByText(server.name).first().waitFor();
    });
  }
  await step("shows both computers", async () => {
    for (const server of servers) await app.page.getByRole("dialog").getByText(server.name).first().waitFor();
    await app.page.waitForTimeout(500);
    await picture("02-computers");
    await app.page.keyboard.press("Escape");
  });

  for (const [index, server] of servers.entries()) {
    const shot = (name) => picture(`${index + 3}-${server.version}-${name}`);
    await step(`${server.version}: thread`, async () => {
      await openThread(server);
      await app.page.getByText("Die Begrüßung nimmt jetzt einen Namen entgegen.").first().waitFor();
      await shot("thread");
    });
    await step(`${server.version}: sends a message and gets the reply`, async () => {
      const replies = app.page.getByText("Die Begrüßung nimmt jetzt einen Namen entgegen.");
      const before = await replies.count();
      await app.page.locator('[contenteditable="true"]').first().click();
      await app.page.keyboard.type("Bitte noch eine Runde");
      await button("Submit message").click();
      await until("the second reply", async () => (await replies.count()) > before, 20_000);
      await shot("chat");
    });
    await step(`${server.version}: diff`, async () => {
      if (!(await app.page.getByText("Open a surface").isVisible())) await button("Toggle right panel").click();
      await app.page.getByRole("button", { name: /^Diff/ }).first().click();
      const file = (name) => app.page.locator("diffs-container").filter({ has: app.page.locator("bdi", { hasText: name }) });
      await file("NOTIZEN.md").waitFor();
      const changed = async () => (await file("gruss.js").evaluate((host) => host.shadowRoot.textContent)).includes('name = "Welt"');
      // The name opens the file, the arrow at the start of the row unfolds the diff.
      if (!(await changed())) await file("gruss.js").click({ position: { x: 12, y: 16 } });
      await until("the changed line", changed, 8_000);
      await shot("diff");
    });
    await step(`${server.version}: files`, async () => {
      await button("Add panel surface").click();
      await app.page.getByRole("menuitem", { name: /^Files/ }).click();
      await app.page.getByRole("treeitem", { name: "README.md" }).click();
      await app.page.getByText("Erfundene Daten für den Starttest.").first().waitFor();
      await shot("files");
    });
    await step(`${server.version}: terminal`, async () => {
      await button("Toggle terminal drawer").click();
      const screen = app.page.locator("pre.sr-only").last();
      await until("the shell prompt", async () => (await screen.textContent()).includes("demo$"), 10_000);
      await app.page.keyboard.type("echo Terminal-$((40+2)) && ls\n");
      await until("the command's output", async () => (await screen.textContent()).includes("Terminal-42"), 10_000);
      await shot("terminal");
    });
  }

  await step("stores the credentials encrypted only", async () => {
    const files = readdirSync(profile, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    const stored = readFileSync(join(profile, "connections.json"), "utf8");
    assert.match(stored, /"encrypted":"/);
    for (const server of servers) {
      for (const entry of files.filter((file) => /\.(json|log|txt)$/.test(file.name))) {
        const text = readFileSync(join(entry.parentPath, entry.name), "utf8");
        assert.ok(!text.includes(`:${server.port}`), `${entry.name} names a server in plain text`);
      }
    }
    assert.doesNotMatch(app.output(), /pair#|bearer|token=/i);
  });

  const problems = app.problems.splice(0);
  await step("reconnects after a restart, in the system's language", async () => {
    await app.stop({ keepProfile: true });
    await open({ language: "de" });
    for (const server of servers) await openThread(server);
    await app.page.getByText("Die Begrüßung nimmt jetzt einen Namen entgegen.").first().waitFor();
    await app.page.getByText("Erledigt", { exact: true }).first().waitFor();
    await picture("08-deutsch");
  });

  await step("keeps working while one computer is gone", async () => {
    await servers[0].stop();
    if (servers.length > 1) {
      await openThread(servers[1]);
      await app.page.getByText("Die Begrüßung nimmt jetzt einen Namen entgegen.").first().waitFor();
    }
    await picture("09-ein-rechner-weg");
  });
  assert.deepEqual(problems, [], "the UI logged errors");
} catch (error) {
  failure = error;
  console.error(error);
  if (app) {
    await app.page.screenshot({ path: join(out, "failure.png") }).catch(() => undefined);
    writeFileSync(join(out, "failure.txt"), `${error.stack}\n\n${app.problems.join("\n")}\n`);
  }
} finally {
  await cleanUp();
}
log(failure ? "FAILED" : "all good");
process.exit(failure ? 1 : 0);
