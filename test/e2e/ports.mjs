// A dev server on the other computer, used through localhost here: from the server list, the command palette and a link
// in the chat. The real T3 server carries the traffic.
//
// Server and app share one machine, and the app notices that on purpose. So a forwarder stands between them and gives
// the "other computer" port numbers of its own: `ports` says which port here a port there means, and all others are free
// there. The app and the server stay as they are. Without `ports` the forwarder leaves everything alone.
import assert from "node:assert/strict";
import { copyFileSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { startForwarder } from "./forwarder.mjs";
import { pair, scenario, showThread } from "./scenario.mjs";
import { freePort, until } from "./server.mjs";

const reaches = (port, host = "127.0.0.1") =>
  new Promise((resolve) => {
    const socket = connect({ port, host, timeout: 1_000 });
    const settle = (value) => () => (socket.destroy(), resolve(value));
    socket.once("connect", settle(true)).once("error", settle(false)).once("timeout", settle(false));
  });

const read = async (port, path = "/") => (await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(8_000) })).text();

/** The size of an answer that ends with the connection, as from a server without keep-alive. */
const sizeUntilClosed = (port, path) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const socket = connect({ port, host: "127.0.0.1" }, () => socket.write(`GET ${path} HTTP/1.0\r\n\r\n`));
    socket.on("data", (data) => (size += data.length)).on("error", reject).on("close", () => resolve(size));
  });

/** Sends `text` through an upgraded connection and returns what comes back. */
const echo = (port, text) =>
  new Promise((resolve, reject) => {
    const asked = request({ port, host: "127.0.0.1", headers: { connection: "Upgrade", upgrade: "echo" } });
    asked.on("error", reject).on("upgrade", (_response, socket) => {
      let answer = "";
      socket.on("data", (data) => {
        answer += data;
        if (answer.length >= text.length) socket.end(() => resolve(answer));
      });
      socket.write(text);
    });
    asked.end();
  });

await scenario(async ({ step, openServer, openApp, defer, bare, out }) => {
  // `real` is where the dev server runs, `known` the number the other computer has for it.
  const [real, known, dead, closed] = [await freePort(), await freePort(), await freePort(), await freePort()];
  let ports = new Map([[real, real], [known, real]]);
  const rewrite = (head) => {
    const line = head.toString("latin1");
    if (ports === null || !line.startsWith("GET /api/preview/tunnel?")) return head;
    return Buffer.from(line.replace(/([?&]port=)(\d+)/, (_, name, port) => name + (ports.get(Number(port)) ?? closed)), "latin1");
  };
  const prepare = async () => {
    const server = await openServer("Rechner Nord");
    copyFileSync(join(import.meta.dirname, "dev-server.mjs"), join(server.workspace, "dev-server.mjs"));
    await server.cli("project", "add", ".");
    await server.cli("thread", "start", ".", `Starte die Seite unter http://localhost:${known}/start`, "--provider", "demo", "--model", "codex:demo/scripted", "--title", "Vorschau", "--wait", "--json");
    return server;
  };
  const [server, app] = await Promise.all([prepare(), openApp({ inspect: bare })]);
  const { page } = app;
  const path = await startForwarder({ target: server, rewrite });
  defer(path.stop);
  if (bare) {
    // Nothing may open on the machine that runs the test.
    await app.inMain(({ shell }) => {
      globalThis.opened = [];
      shell.openExternal = async (url) => void globalThis.opened.push(url);
    });
  }
  const opened = () => until("the browser", () => app.inMain(() => globalThis.opened.shift()), 10_000);
  const button = (name) => page.getByRole("button", { name }).first();
  const forwards = () => page.evaluate(() => window.desktopBridge.preview.listPortForwards());
  const ask = (port) =>
    page.evaluate(([port]) => {
      const environment = location.hash.match(/#\/([^/]+)\//)?.[1] ?? location.pathname.split("/")[1];
      return window.desktopBridge.preview.forwardPort(decodeURIComponent(environment), port).then(() => "forwarded", (error) => error.message);
    }, [port]);

  await page.getByText("No computer connected").waitFor();
  await pair(page, server, path.origin);
  await page.keyboard.press("Escape");
  await showThread(page, "Vorschau");

  await button("Toggle terminal drawer").click();
  const screen = page.locator("pre.sr-only").last();
  await until("the shell prompt", async () => (await screen.textContent()).includes("demo$"), 10_000);
  await page.keyboard.type(`node dev-server.mjs ${real}\n`);
  const row = page.getByRole("listitem").filter({ hasText: `localhost:${real}` });
  const showServers = async () => {
    if (!(await row.isVisible())) await button("Toggle thread details panel").click();
    await row.waitFor({ timeout: 15_000 });
  };

  let local;
  await step("a dev server of the thread is forwarded from the list, here on a free port", async () => {
    await showServers();
    await row.hover();
    await button(`Forward localhost:${real} to this machine`).click();
    await row.getByText(/Forwarded to :\d+/).waitFor();
    const [forward, ...others] = await forwards();
    assert.deepEqual(others, []);
    assert.equal(forward.remotePort, real);
    // The dev server itself holds the port on this machine.
    assert.notEqual(forward.localPort, real);
    local = forward.localPort;
    assert.match(await read(local), new RegExp(`Demo-Seite.*127\\.0\\.0\\.1:${local}`));
    await page.screenshot({ path: join(out, "ports-1-list.png") });
  });

  await step("large answers, parallel requests and live-reload sockets arrive whole", async () => {
    const big = await read(local, "/gross");
    assert.equal(big.length, 12 * 1024 * 1024);
    assert.equal(big.replaceAll("Agent Remote ", "").length, big.length % 13);
    assert.ok((await sizeUntilClosed(local, "/gross")) > big.length);
    const answers = await Promise.all(Array.from({ length: 20 }, () => read(local, "/langsam")));
    assert.deepEqual(new Set(answers), new Set(["langsam"]));
    const text = "Änderung ".repeat(20_000);
    assert.equal(await echo(local, text), text);
  });

  await step("the port is open on 127.0.0.1 and nowhere else", async () => {
    assert.ok(await reaches(local));
    const others = Object.values(networkInterfaces()).flat().filter(({ family, internal }) => family === "IPv4" && !internal);
    for (const address of ["::1", ...others.map(({ address }) => address)]) {
      assert.ok(!(await reaches(local, address)), "the forward answers on another address");
    }
    if (process.platform !== "linux") return;
    const port = `:${local.toString(16).toUpperCase().padStart(4, "0")}`;
    const listening = ["tcp", "tcp6"].flatMap((name) => readFileSync(`/proc/net/${name}`, "utf8").split("\n").slice(1))
      .map((line) => line.trim().split(/\s+/)).filter(([, address, , state]) => state === "0A" && address.endsWith(port));
    assert.deepEqual(listening.map(([, address]) => address), [`0100007F${port}`]);
  });

  if (bare) {
    await step("links open in the browser of this computer, through a forward", async () => {
      await page.getByRole("main").getByText(`http://localhost:${known}/start`).last().click();
      assert.equal(await opened(), `http://localhost:${known}/start`);
      assert.match(await read(known, "/start"), /Demo-Seite/);
      // The panel closes when something outside of it is clicked.
      await row.waitFor({ state: "hidden" });
      // The second line of the terminal: "Demo-Server bereit: http://localhost:…". The text is drawn, not a link in the page.
      await page.locator("canvas").last().click({ position: { x: 250, y: 30 }, modifiers: ["ControlOrMeta"] });
      assert.equal(await opened(), `http://localhost:${local}/`);
      await showServers();
      await row.getByText(`localhost:${real}`).click();
      assert.equal(await opened(), `http://localhost:${local}/`);
    });
  }

  await step("the command palette forwards a typed port and stops it", async () => {
    const palette = page.getByRole("dialog", { name: "Command palette" });
    const search = palette.getByRole("combobox");
    const choose = async (text) => (await search.fill(text), await palette.getByRole("option", { name: text }).first().click());
    await page.keyboard.press("ControlOrMeta+k");
    await choose("Forwarded ports");
    await search.fill(String(dead));
    await palette.getByText(`Forward port ${dead} from Rechner Nord`).click();
    await page.getByText(`Forwarded port ${dead}`).waitFor();
    assert.ok(await reaches(dead));
    // Nothing listens on it over there: the connection ends, and the forward stays.
    await assert.rejects(read(dead), /fetch failed/);
    assert.ok(await reaches(dead));
    await page.keyboard.press("ControlOrMeta+k");
    await choose("Forwarded ports");
    await choose(`localhost:${dead}`);
    await choose("Stop forwarding");
    await until("the port to close", async () => !(await reaches(dead)));
  });

  await step("ports that cannot be forwarded are refused with a reason", async () => {
    assert.match(await ask(80), /Ports unter 1024/);
    for (const port of [0, 65_536, 1.5, "8080"]) assert.notEqual(await ask(port), "forwarded");
    const table = ports;
    ports = null;
    assert.match(await ask(await freePort()), /LoopbackTunnelSameMachineError/);
    ports = table;
  });

  await step("stopping closes the port and what runs through it", async () => {
    await showServers();
    let running = true;
    void sizeUntilClosed(local, "/wartet").catch(() => undefined).then(() => (running = false));
    await page.waitForTimeout(500);
    assert.ok(running);
    await button(`Stop forwarding localhost:${real}`).click();
    await until("the running request to end", () => !running, 5_000);
    assert.ok(!(await reaches(local)));
    await row.getByText(/Forwarded to/).waitFor({ state: "hidden" });
  });

  await step("a reload closes every port", async () => {
    assert.equal(await ask(known), "forwarded");
    assert.ok(await reaches(known));
    await page.reload();
    await until("the port to close", async () => !(await reaches(known)));
    assert.deepEqual(await forwards(), []);
  });
});
