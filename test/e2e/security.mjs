// What a hostile file, page or chat message could try: foreign pages, new windows, injected code, a crash loop.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { pair, scenario, showThread } from "./scenario.mjs";
import { until } from "./server.mjs";

await scenario(async ({ step, bare, log, openServer, openApp, defer, out }) => {
  // Stands for any website: it must never be asked for anything.
  const asked = [];
  const foreign = createServer((request, response) => {
    asked.push(request.url);
    response.writeHead(200, { "content-type": "text/html", "access-control-allow-origin": "*" }).end("<h1>Fremde Seite</h1>");
  });
  foreign.on("upgrade", (request, socket) => (asked.push(request.url), socket.destroy()));
  await new Promise((resolve) => foreign.listen(0, "127.0.0.1", resolve));
  defer(() => foreign.close());
  const website = `http://127.0.0.1:${foreign.address().port}`;

  const prepare = async () => {
    const server = await openServer("Rechner Nord");
    writeFileSync(
      join(server.workspace, "seite.html"),
      `<h1>Erfundene Seite</h1><p id="p">ohne Skript</p><iframe src="${website}/im-dokument"></iframe>
       <img src="${website}/bild"><link rel="stylesheet" href="${website}/stil"><script src="${website}/skript"></script>
       <script>
         p.textContent = "mit Skript";
         try { open("${website}/fenster-aus-dokument") } catch {}
         fetch("${website}/abruf").catch(() => {});
         try { new WebSocket("${website.replace("http", "ws")}/socket") } catch {}
         try { new Worker(URL.createObjectURL(new Blob(['fetch("${website}/worker").catch(() => {}); new WebSocket("${website.replace("http", "ws")}/worker-socket")']))) } catch {}
         const inner = document.createElement("iframe");
         inner.srcdoc = '<img src="${website}/im-rahmen"><script>fetch("${website}/abruf-im-rahmen").catch(() => {})</' + "script>";
         document.body.append(inner);
       </script>`,
    );
    await server.cli("project", "add", ".");
    await server.cli("thread", "start", ".", "Bitte die Begrüßung anpassen", "--provider", "demo", "--model", "codex:demo/scripted", "--title", "Begrüßung", "--wait", "--json");
    return server;
  };
  const [server, app] = await Promise.all([prepare(), openApp({ inspect: bare, switches: ["--use-fake-device-for-media-stream"] })]);
  const { page } = app;
  if (bare) {
    // Nothing may open on the machine that runs the test.
    await app.inMain(({ shell }) => {
      globalThis.opened = [];
      shell.openExternal = async (url) => void globalThis.opened.push(url);
    });
  }
  const opened = () => app.inMain(() => globalThis.opened.splice(0));
  await page.getByText("No computer connected").waitFor();
  await pair(page, server);
  await page.keyboard.press("Escape");

  await step("runs no injected code", async () => {
    const result = await page.evaluate(async () => {
      const holder = document.createElement("div");
      holder.innerHTML = '<img src="x:" onerror="window.injected = 1"><a href="javascript:window.injected = 2">x</a>';
      document.body.append(holder);
      holder.querySelector("a").click();
      const script = document.createElement("script");
      script.textContent = "window.injected = 3";
      document.body.append(script);
      const remote = document.createElement("script");
      remote.src = "data:text/javascript,window.injected = 4";
      document.body.append(remote);
      await new Promise((resolve) => setTimeout(resolve, 300));
      // The DevTools protocol lifts the ban on eval while it evaluates, so this waits for a turn of its own.
      let evaluated = "ran";
      try { (0, eval)("1"); } catch { evaluated = "refused"; }
      holder.remove();
      return { injected: window.injected ?? null, evaluated, node: typeof window.require, process: typeof window.process };
    });
    assert.deepEqual(result, { injected: null, evaluated: "refused", node: "undefined", process: "undefined" });
  });

  await step("grants no camera, location or device access", async () => {
    const denied = await page.evaluate(async () => ({
      camera: await navigator.mediaDevices.getUserMedia({ video: true }).then(() => "granted", (error) => error.name),
      location: await new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve("granted"), (error) => resolve(error.code))),
      midi: await navigator.requestMIDIAccess({ sysex: true }).then(() => "granted", (error) => error.name),
    }));
    assert.equal(denied.location, 1);
    assert.match(denied.camera, /NotAllowedError|NotFoundError/);
    assert.notEqual(denied.midi, "granted");
  });

  await step("shows files from a paired computer in a frame, but no foreign page", async () => {
    await showThread(page, "Begrüßung");
    await page.getByText("Die Begrüßung nimmt jetzt einen Namen entgegen.").first().waitFor();
    if (!(await page.getByText("Open a surface").isVisible())) await page.getByRole("button", { name: "Toggle right panel" }).first().click();
    await page.getByRole("button", { name: /^Files/ }).first().click();
    await page.getByRole("treeitem", { name: "seite.html" }).click();
    const preview = await until("the preview", () => page.frames().find((frame) => frame.url().startsWith(`${server.origin}/api/assets/`)));
    await preview.getByText("mit Skript").waitFor();
    assert.equal(await preview.evaluate(() => typeof window.desktopBridge), "undefined");
    await page.screenshot({ path: join(out, "security-html.png") });
    await page.evaluate((url) => {
      const frame = document.createElement("iframe");
      frame.src = url;
      document.body.append(frame);
    }, `${website}/im-fenster`);
    await page.waitForTimeout(500);
    assert.deepEqual(asked, []);
  });

  await step("keeps the bridge out of frames", async () => {
    const inFrame = await page.evaluate(async () => {
      const frame = document.createElement("iframe");
      frame.src = "/index.html";
      document.body.append(frame);
      await new Promise((resolve) => (frame.onload = resolve));
      const found = typeof frame.contentWindow.desktopBridge;
      frame.remove();
      return found;
    });
    assert.equal(inFrame, "undefined");
  });

  await step("tells frames nothing about the microphones", async () => {
    const names = (frame) => frame.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).map((device) => device.label).filter(Boolean));
    assert.ok((await names(page.mainFrame())).length > 0, "the app itself sees no microphone, so this proves nothing");
    await page.evaluate((url) => {
      const frame = document.createElement("iframe");
      frame.allow = "microphone";
      frame.src = url;
      document.body.append(frame);
    }, `${server.origin}/.well-known/t3/environment?frame`);
    const frame = await until("the frame", () => page.frames().find((candidate) => candidate.url().endsWith("environment?frame")));
    assert.deepEqual(await names(frame), []);
  });

  if (!bare) return log("--  skipped: new windows and crashes (need a bare Electron)");

  await step("opens web links in the system browser only, and not without limit", async () => {
    assert.deepEqual(await opened(), [`${website}/fenster-aus-dokument`]);
    await page.evaluate((url) => {
      for (const bad of ["file:///etc/passwd", "vscode://file/x", "javascript:alert(1)", "agent-remote://app/", "https://user:pw@example.com/"]) window.open(bad);
      location.href = `${url}/navigation`;
    }, website);
    await until("the link", async () => (await app.inMain(() => globalThis.opened.length)) > 0);
    assert.deepEqual(await opened(), [`${website}/navigation`]);
    await page.evaluate((url) => { for (let i = 0; i < 40; i++) window.open(`${url}/${i}`); }, website);
    await page.waitForTimeout(300);
    const flood = (await opened()).length;
    assert.ok(flood > 0 && flood <= 10, `${flood} windows`);
    assert.equal(await app.inMain(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
    assert.match(page.url(), /^agent-remote:\/\/app\//);
    assert.deepEqual(asked, []);
  });

  await step("reloads after a crash, but asks when it keeps crashing", async () => {
    await app.inMain(({ dialog }) => {
      globalThis.dialogs = [];
      dialog.showMessageBox = async (_window, { message }) => (globalThis.dialogs.push(message), { response: 0 });
    });
    for (let crash = 1; crash <= 4; crash++) {
      const { back, ...state } = await app.inMain(async ({ BrowserWindow }) => {
        const { webContents } = BrowserWindow.getAllWindows()[0];
        const seen = [];
        for (const name of ["render-process-gone", "did-start-navigation", "did-navigate", "dom-ready", "did-fail-load", "did-finish-load"]) {
          webContents.on(name, () => seen.push(name));
        }
        const loaded = new Promise((resolve) => webContents.once("did-finish-load", () => resolve(true)));
        // Not forcefullyCrashRenderer: on GitHub's Linux machines nothing happens then.
        process.kill(webContents.getOSProcessId(), "SIGKILL");
        const back = await Promise.race([loaded, new Promise((resolve) => setTimeout(resolve, 15_000, false))]);
        return { back, crashed: webContents.isCrashed(), loading: webContents.isLoading(), seen };
      });
      assert.ok(back, `crash ${crash}: the page did not come back, ${JSON.stringify(state)}`);
      const dialogs = await app.inMain(() => globalThis.dialogs);
      assert.deepEqual(dialogs, crash < 4 ? [] : ["Die Oberfläche ist mehrmals abgestürzt"], `crash ${crash}`);
    }
  });
});
