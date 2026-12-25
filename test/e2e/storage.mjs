// Damaged files, a refused keychain and a lost key: the app always starts, says what is wrong and loses nothing.
// Native dialogs and the keychain are replaced inside the main process, so this needs a bare Electron with dist/app.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addComputer, pair, pairingLink, scenario } from "./scenario.mjs";
import { until } from "./server.mjs";

/** Records every dialog and answers with the first button. */
function answerDialogs({ dialog }) {
  globalThis.dialogs = [];
  dialog.showMessageBox = async (...given) => (globalThis.dialogs.push(given.at(-1).message), { response: 0 });
}

function lockKeychain({ dialog, safeStorage }) {
  globalThis.dialogs = [];
  // The second button: go on without the saved computers.
  dialog.showMessageBox = async (...given) => (globalThis.dialogs.push(given.at(-1).message), { response: 1 });
  safeStorage.isEncryptionAvailable = () => false;
}

await scenario(async ({ step, root, bare, log, openServer, openApp, out }) => {
  if (!bare) return log("--  skipped: needs a bare Electron");
  const userData = join(root, "profile");
  mkdirSync(userData);
  const file = (name) => join(userData, name);
  const read = (name) => readFileSync(file(name), "utf8");
  const kept = (name) => readdirSync(userData).filter((entry) => entry.startsWith(`${name}.unreadable-`));
  const dialogs = (app) => app.inMain(() => globalThis.dialogs.splice(0));
  const start = (beforeStart, options) => openApp({ userData, beforeStart, ...options });

  const damaged = { "settings.json": '{"language":', "connections.json": '{"version":1,"encrypted":"AAAA', "window.json": '{"x":1e9,"width":"a"}' };
  for (const [name, text] of Object.entries(damaged)) writeFileSync(file(name), text);
  let app;
  let server;

  await step("starts with every file damaged and keeps them", async () => {
    [server, app] = await Promise.all([openServer("Rechner Nord"), start(answerDialogs)]);
    await app.page.getByText("No computer connected").waitFor();
    assert.deepEqual(await dialogs(app), ["Die gespeicherten Rechner sind nicht lesbar"]);
    for (const name of ["settings", "connections"]) {
      assert.equal(kept(name).length, 1, name);
      assert.equal(read(kept(name)[0]), damaged[`${name}.json`]);
    }
  });

  await step("pairs again afterwards", async () => {
    await pair(app.page, server);
    assert.match(read("connections.json"), /^\{"version":1,"encrypted":"[\w+/=]+"\}$/m);
    assert.deepEqual(await dialogs(app), []);
    await app.stop();
  });

  await step("starts without the keychain, says so and leaves the saved computers alone", async () => {
    const before = read("connections.json");
    app = await start(lockKeychain);
    await app.page.getByText("No computer connected").waitFor();
    assert.deepEqual(await dialogs(app), ["Kein Zugriff auf den Schlüsselbund"]);
    const dialog = await addComputer(app.page, await pairingLink(server));
    await until("the hint after trying to save", async () => (await dialogs(app)).includes("Kein Zugriff auf den Schlüsselbund"), 10_000);
    await dialog.getByText(/secure storage/i).first().waitFor();
    await app.page.screenshot({ path: join(out, "storage-locked.png"), style: "input { visibility: hidden !important }" });
    assert.equal(read("connections.json"), before);
    await app.stop();
  });

  await step("finds them again with the keychain, even with odd settings", async () => {
    writeFileSync(file("settings.json"), JSON.stringify({ language: 42, theme: [], sidebarThreadSortOrder: "none", unknown: { a: 1 } }));
    app = await start(answerDialogs);
    await app.page.getByText("What should we work on?").waitFor();
    assert.deepEqual(await dialogs(app), []);
  });

  await step("keeps a list this version cannot read when the UI starts over", async () => {
    // As written by a future version: encrypted correctly, but with an unknown layout.
    const encrypted = await app.inMain(
      ({ safeStorage }) => safeStorage.encryptString(JSON.stringify({ schemaVersion: 99, targets: [{ environmentId: "demo" }] })).toString("base64"),
    );
    await app.stop();
    const future = `${JSON.stringify({ version: 1, encrypted })}\n`;
    writeFileSync(file("connections.json"), future);
    app = await start(answerDialogs);
    await app.page.getByText("No computer connected").waitFor();
    await pair(app.page, server);
    assert.deepEqual(await dialogs(app), ["Die Liste deiner Rechner wurde geleert"]);
    assert.ok(kept("connections").some((name) => read(name) === future));
  });

  await step("never writes a token or an address in plain text", async () => {
    for (const entry of readdirSync(userData, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(json|log|txt)$/.test(entry.name)) continue;
      assert.ok(!readFileSync(join(entry.parentPath, entry.name), "utf8").includes(`:${server.port}`), entry.name);
    }
    assert.doesNotMatch(app.output(), /pair#|bearer|token=/i);
  });
});
