// The window itself: right-click menu, held keys, zoom, and what happens once it is closed, as on a Mac.
// All of it is out of reach for a page, so this needs a bare Electron with dist/app.
import assert from "node:assert/strict";
import { pair, scenario, showThread } from "./scenario.mjs";
import { until } from "./server.mjs";

await scenario(async ({ step, bare, log, openServer, openApp }) => {
  if (!bare) return log("--  skipped: needs a bare Electron");
  const prepare = async () => {
    const server = await openServer("Rechner Nord");
    await server.cli("project", "add", ".");
    await server.cli("thread", "start", ".", "Bitte die Begrüßung anpassen", "--provider", "demo", "--model", "codex:demo/scripted", "--title", "Begrüßung", "--wait", "--json");
    return server;
  };
  const [server, app] = await Promise.all([prepare(), openApp({ inspect: true })]);
  const { page } = app;
  await page.getByText("No computer connected").waitFor();
  await pair(page, server);
  await page.keyboard.press("Escape");
  await showThread(page, "Begrüßung");
  await app.inMain(({ app: main, Menu }) => {
    globalThis.menus = [];
    Menu.prototype.popup = function () {
      globalThis.menus.push(this.items.map((item) => item.label || item.type));
    };
    // On Linux the app ends with its last window. A Mac keeps it running.
    main.removeAllListeners("window-all-closed");
    main.on("window-all-closed", () => undefined);
  });
  const menus = () => app.inMain(() => globalThis.menus.splice(0));
  const windows = () => app.inMain(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const chooseFromMenu = (label) =>
    app.inMain(({ Menu }, wanted) => {
      const items = (menu) => menu.items.flatMap((item) => [item, ...(item.submenu ? items(item.submenu) : [])]);
      items(Menu.getApplicationMenu()).find((item) => item.label === wanted).click();
    }, label);
  const openPage = () =>
    until("the new window", () => app.browser.contexts()[0].pages().find((candidate) => !candidate.isClosed() && candidate.url().startsWith("agent-remote://app")), 10_000);

  await step("a right-click offers to copy and paste", async () => {
    const composer = page.locator('[contenteditable="true"]').first();
    await composer.click();
    await page.keyboard.type("Hallo");
    await composer.click({ button: "right" });
    const [edit] = await until("the menu", async () => { const found = await menus(); return found.length > 0 && found; }, 5_000);
    assert.deepEqual(edit.slice(-4), ["Ausschneiden", "Kopieren", "Einsetzen", "Alles auswählen"]);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Delete");
    const reply = page.getByText("Die Begrüßung nimmt jetzt einen Namen entgegen.").first();
    await reply.evaluate((element) => getSelection().selectAllChildren(element));
    await reply.click({ button: "right" });
    const [read] = await until("the menu", async () => { const found = await menus(); return found.length > 0 && found; }, 5_000);
    assert.deepEqual(read, ["Kopieren"]);
  });

  await step("Command-W belongs to the UI, once per press", async () => {
    const taken = await app.inMain(({ Menu }) => {
      const items = (menu) => menu.items.flatMap((item) => [item, ...(item.submenu ? items(item.submenu) : [])]);
      return items(Menu.getApplicationMenu()).filter((item) => /\+w$/i.test(item.accelerator ?? "") || item.role === "close").map((item) => item.label);
    });
    assert.deepEqual(taken, []);
    await page.evaluate(() => {
      window.pressed = [];
      window.addEventListener("keydown", (event) => event.key === "w" && window.pressed.push(event.repeat), true);
    });
    await app.inMain(({ BrowserWindow }) => {
      const { webContents } = BrowserWindow.getAllWindows()[0];
      webContents.focus();
      const held = process.platform === "darwin" ? "meta" : "control";
      webContents.sendInputEvent({ type: "keyDown", keyCode: "w", modifiers: [held] });
      for (let i = 0; i < 5; i++) webContents.sendInputEvent({ type: "keyDown", keyCode: "w", modifiers: [held, "isautorepeat"] });
      webContents.sendInputEvent({ type: "keyUp", keyCode: "w", modifiers: [held] });
    });
    await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(() => window.pressed), [false]);
    assert.equal(await windows(), 1);
  });

  await step("zooms in steps and back", async () => {
    const level = () => app.inMain(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomLevel());
    await chooseFromMenu("Vergrößern");
    await chooseFromMenu("Vergrößern");
    assert.equal(await level(), 1);
    for (let i = 0; i < 12; i++) await chooseFromMenu("Verkleinern");
    assert.equal(await level(), -3);
    await chooseFromMenu("Originalgröße");
    assert.equal(await level(), 0);
  });

  await step("opens one window again, however often the Dock icon is clicked", async () => {
    await chooseFromMenu("Fenster schließen");
    await until("the window to close", async () => (await windows()) === 0, 5_000);
    await app.inMain(({ app: main }) => { for (let i = 0; i < 3; i++) main.emit("activate"); });
    const again = await openPage();
    await again.getByText("Begrüßung").first().waitFor();
    await again.waitForTimeout(300);
    assert.equal(await windows(), 1);
  });

  await step("a second start opens the window too", async () => {
    await chooseFromMenu("Fenster schließen");
    await until("the window to close", async () => (await windows()) === 0, 5_000);
    await app.inMain(({ app: main }) => void main.emit("second-instance"));
    await (await openPage()).getByText("Begrüßung").first().waitFor();
    assert.equal(await windows(), 1);
  });

  await step("the settings open from the menu, with or without a window", async () => {
    const shown = (current) => current.getByRole("region", { name: "Settings content" }).waitFor();
    const current = await openPage();
    await chooseFromMenu("Einstellungen …");
    await shown(current);
    await chooseFromMenu("Fenster schließen");
    await until("the window to close", async () => (await windows()) === 0, 5_000);
    await chooseFromMenu("Einstellungen …");
    await shown(await openPage());
    assert.equal(await windows(), 1);
  });
});
