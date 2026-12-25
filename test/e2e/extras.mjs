// Notifications with the number on the Dock icon, and voice input. The macOS side cannot run here: its permission
// questions, its notification centre and the Dock are replaced where Electron calls them.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { openSettings, pair, scenario, showThread } from "./scenario.mjs";
import { until } from "./server.mjs";

const TONE_HZ = 440;
const SPOKEN = "Bitte die Begrüßung ändern";

/** Five seconds of a tone as a WAV file, for Chromium's fake microphone. */
function writeTone(path) {
  const rate = 48_000;
  const samples = Int16Array.from({ length: rate * 5 }, (_, i) => Math.sin((2 * Math.PI * TONE_HZ * i) / rate) * 16_000);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.byteLength, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.byteLength, 40);
  writeFileSync(path, Buffer.concat([header, Buffer.from(samples.buffer)]));
}

/** Volume and pitch of a recording as the app uploads it: options with their length in front, then samples at 16 kHz. */
function measure(body) {
  const length = body.readUInt32LE(0);
  const audio = body.subarray(4 + (length & 0x7fffffff));
  const pcm16 = length > 0x7fffffff;
  const at = (i) => (pcm16 ? audio.readInt16LE(i * 2) / 32_768 : audio.readFloatLE(i * 4));
  const count = audio.length / (pcm16 ? 2 : 4);
  let [peak, crossings] = [0, 0];
  for (let i = 1; i < count; i++) {
    peak = Math.max(peak, Math.abs(at(i)));
    if (at(i - 1) < 0 && at(i) >= 0) crossings++;
  }
  return { seconds: count / 16_000, peak, hertz: crossings / (count / 16_000) };
}

/**
 * Stands between app and server and leaves everything alone, until `ready` is set. Then it acts as a computer with a
 * speech model, which the test cannot download: it says so, takes the recording and answers with a fixed sentence.
 */
async function startSpeechDesk(server) {
  const desk = { ready: false, recordings: [] };
  const sockets = new Set();
  const http = createServer((asked, answer) => {
    const path = asked.url.split("?")[0];
    const chunks = [];
    asked.on("data", (chunk) => chunks.push(chunk)).on("end", () => {
      const sent = Buffer.concat(chunks);
      if (desk.ready && asked.method === "POST" && path === "/api/voice/transcribe") {
        desk.recordings.push({ body: sent, authorized: Boolean(asked.headers.authorization) });
        answer.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": asked.headers.origin });
        return answer.end(JSON.stringify({ text: SPOKEN }));
      }
      const passed = request({ host: server.host, port: server.port, method: asked.method, path: asked.url, headers: { ...asked.headers, "accept-encoding": "identity" } });
      passed.on("response", async (real) => {
        let body = Buffer.concat(await real.toArray());
        if (desk.ready && asked.method === "GET" && path === "/api/voice/status") {
          body = Buffer.from(JSON.stringify({ ...JSON.parse(body), state: "ready", supportsStreaming: false, supportsBufferedStreaming: false }));
        }
        const { "transfer-encoding": _, ...headers } = real.headers;
        answer.writeHead(real.statusCode, { ...headers, "content-length": body.length }).end(body);
      });
      passed.on("error", () => answer.destroy()).end(sent);
    });
  });
  http.on("connection", (socket) => (sockets.add(socket), socket.on("close", () => sockets.delete(socket))));
  http.on("upgrade", (asked, socket, head) => {
    const real = connect(server.port, server.host);
    const lines = asked.rawHeaders.flatMap((value, i, all) => (i % 2 ? [] : [`${value}: ${all[i + 1]}`]));
    real.write(`${asked.method} ${asked.url} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
    real.write(head);
    socket.pipe(real).pipe(socket);
    socket.on("error", () => real.destroy()).on("close", () => real.destroy());
    real.on("error", () => socket.destroy()).on("close", () => socket.destroy());
  });
  await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
  desk.origin = `http://127.0.0.1:${http.address().port}`;
  desk.stop = async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => http.close(resolve));
  };
  return desk;
}

await scenario(async ({ root, step, log, openServer, openApp, defer, bare, out }) => {
  const tone = join(root, "ton.wav");
  writeTone(tone);
  const ids = {};
  const prepare = async () => {
    const server = await openServer("Rechner Nord");
    await server.cli("project", "add", ".");
    for (const title of ["Erster Thread", "Zweiter Thread"]) {
      const answer = await server.cli("thread", "start", ".", "Bitte die Begrüßung um einen Namen erweitern.", "--provider", "demo", "--model", "codex:demo/scripted", "--title", title, "--wait", "--json");
      ids[title] = JSON.parse(answer).threadId;
    }
    return server;
  };
  const [server, app] = await Promise.all([
    prepare(),
    // Without --use-fake-ui-for-media-stream: the app itself has to allow the microphone.
    openApp({ inspect: bare, switches: ["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${tone}`] }),
  ]);
  const { page } = app;
  const desk = await startSpeechDesk(server);
  defer(desk.stop);

  await page.getByText("No computer connected").waitFor();
  await pair(page, server, desk.origin);
  await page.keyboard.press("Escape");
  await showThread(page, "Erster Thread");

  await step("a finished thread shows a notification, without any setting changed", async () => {
    assert.equal(await page.evaluate(() => Notification.permission), "granted");
    await page.evaluate(() => {
      globalThis.shown = [];
      const Original = Notification;
      globalThis.Notification = class extends Original {
        constructor(title, options) {
          super(title, options);
          shown.push(this);
        }
      };
      // Playwright makes every page believe that it has the focus.
      document.hasFocus = () => false;
    });
    if (bare) {
      await app.inMain(({ app, BrowserWindow }) => {
        globalThis.badges = [];
        app.setBadgeCount = (count) => badges.push(count) > 0;
        BrowserWindow.getAllWindows()[0].hide();
      });
    }
    await server.cli("thread", "send", ids["Zweiter Thread"], "Noch einmal bitte.", "--wait", "--json");
    const notes = () => page.evaluate(() => shown.map(({ title, body }) => ({ title, body })));
    await until("the notification", async () => (await notes()).length > 0);
    assert.deepEqual(await notes(), [{ title: "Thread completed", body: "Zweiter Thread" }]);
    if (bare) await until("the number", async () => (await app.inMain(() => badges.at(-1))) === 1);
  });

  await step("a click on it brings the window and the thread, and clears the number", async () => {
    await page.evaluate(() => shown[0].dispatchEvent(new Event("click")));
    await page.getByRole("main").getByText("Zweiter Thread", { exact: true }).first().waitFor();
    if (!bare) return;
    await until("the window", () => app.inMain(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()));
    await until("the number to go", async () => (await app.inMain(() => badges.at(-1))) === 0);
  });

  await step("speech is only turned into text on a paired computer", async () => {
    await openSettings(page, "voice");
    await page.getByRole("combobox", { name: "Transcribe with" }).click();
    const choices = await page.getByRole("option").allInnerTexts();
    assert.ok(choices.includes("Rechner Nord"));
    assert.ok(!(await page.locator("body").innerText()).includes("On this Mac"));
    await page.getByRole("option", { name: "Rechner Nord", exact: true }).click();
    await page.screenshot({ path: join(out, "extras-1-voice.png") });
  });

  await step("a computer without a speech model offers to load one", async () => {
    await page.evaluate(() => history.back());
    await showThread(page, "Zweiter Thread");
    await page.getByRole("button", { name: "Start voice input" }).click();
    const dialog = page.getByRole("dialog", { name: "Set up voice input" });
    await dialog.getByText("Your audio is transcribed on Rechner Nord").waitFor();
    await page.screenshot({ path: join(out, "extras-2-setup.png") });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  });

  // On a Mac macOS itself asks here, and nobody can answer on a test machine.
  if (!bare) return log("skipped  recording, which needs access to the main process");

  const record = () => page.getByRole("button", { name: "Start voice input" }).click();
  await step("a recording reaches the computer as sound, and its text the message", async () => {
    desk.ready = true;
    // The way through macOS: it is asked first, and its answer decides.
    await app.inMain(({ systemPreferences }) => {
      Object.defineProperty(process, "platform", { value: "darwin" });
      globalThis.asked = [];
      systemPreferences.getMediaAccessStatus = () => "not-determined";
      systemPreferences.askForMediaAccess = async (kind) => asked.push(kind) > 0;
    });
    await record();
    const stop = page.getByRole("button", { name: "Stop voice input" });
    await stop.waitFor();
    await page.waitForTimeout(2_000);
    await page.screenshot({ path: join(out, "extras-3-recording.png") });
    await stop.click();
    await page.getByRole("textbox").getByText(SPOKEN).waitFor();
    assert.deepEqual(await app.inMain(() => asked), ["microphone"]);
    const [{ body, authorized }] = desk.recordings;
    const heard = measure(body);
    assert.ok(authorized);
    assert.ok(heard.seconds > 1.5 && heard.seconds < 6, `${heard.seconds} s`);
    assert.ok(Math.abs(heard.hertz - TONE_HZ) < 15, `${heard.hertz} Hz`);
    assert.ok(heard.peak > 0.2, `peak ${heard.peak}`);
  });

  await step("a blocked microphone is explained, with the way to the setting", async () => {
    await app.inMain(({ dialog, shell, systemPreferences }) => {
      Object.assign(globalThis, { explained: [], opened: [] });
      systemPreferences.getMediaAccessStatus = () => "denied";
      dialog.showMessageBox = async (_window, options) => (explained.push(options), { response: 0 });
      shell.openExternal = async (url) => void opened.push(url);
    });
    await record();
    await page.getByText("Mic blocked").waitFor();
    await page.screenshot({ path: join(out, "extras-4-blocked.png") });
    const { explained, opened } = await app.inMain(() => ({ explained, opened }));
    assert.equal(explained.length, 1);
    assert.match(explained[0].detail, /Mikrofon/);
    assert.deepEqual(opened, ["x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"]);
    assert.equal(desk.recordings.length, 1);
  });

  await step("the page's own rules blocked nothing of it", () => assert.deepEqual(app.problems.filter((problem) => /Content Security|worklet/i.test(problem)), []));
});
