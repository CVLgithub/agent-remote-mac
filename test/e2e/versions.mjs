// A computer whose T3 server speaks another protocol version: the app explains it, and other computers keep working.
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { addComputer, pair, pairingLink, scenario } from "./scenario.mjs";
import { until } from "./server.mjs";

const DESCRIPTOR = "/.well-known/t3/environment";

/** Passes everything on to the server, but can claim another protocol version, as after an update of that computer. */
async function startDisguise(server) {
  let version = null;
  const sockets = new Set();
  const proxy = createServer((incoming, outgoing) => {
    // Uncompressed, so the descriptor can be rewritten.
    const headers = { ...incoming.headers, "accept-encoding": "identity" };
    const upstream = request({ host: server.host, port: server.port, path: incoming.url, method: incoming.method, headers }, async (answer) => {
      if (version === null || new URL(incoming.url, server.origin).pathname !== DESCRIPTOR || incoming.method !== "GET") {
        outgoing.writeHead(answer.statusCode, answer.headers);
        return answer.pipe(outgoing);
      }
      const chunks = await answer.toArray();
      const body = JSON.stringify({ ...JSON.parse(Buffer.concat(chunks).toString()), orchestrationProtocolVersion: version });
      const { "content-length": _, "transfer-encoding": __, ...headers } = answer.headers;
      outgoing.writeHead(200, { ...headers, "content-length": Buffer.byteLength(body) }).end(body);
    });
    upstream.on("error", () => outgoing.destroy());
    incoming.pipe(upstream);
  });
  proxy.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket)).on("error", () => undefined);
  });
  proxy.on("upgrade", (incoming, socket, head) => {
    // As a real server does when the versions differ. The app may connect without asking for the descriptor again.
    if (version !== null) return socket.end("HTTP/1.1 426 Upgrade Required\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
    const upstream = connect(server.port, server.host, () => {
      const headers = incoming.rawHeaders.flatMap((value, index, all) => (index % 2 ? [] : [`${value}: ${all[index + 1]}`]));
      upstream.write(`GET ${incoming.url} HTTP/1.1\r\n${headers.join("\r\n")}\r\n\r\n`);
      upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on("error", () => socket.destroy()).on("close", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${proxy.address().port}`,
    /** The server "restarts" with another version. */
    become: (next) => {
      version = next;
      for (const socket of sockets) socket.destroy();
    },
    stop: () => {
      for (const socket of sockets) socket.destroy();
      proxy.close();
    },
  };
}

await scenario(async ({ step, openServer, openApp, defer, out }) => {
  const [north, south, { page }] = await Promise.all([openServer("Rechner Nord"), openServer("Rechner Süd"), openApp()]);
  const { orchestrationProtocolVersion: ours } = await (await fetch(north.origin + DESCRIPTOR)).json();
  const disguise = await startDisguise(north);
  defer(disguise.stop);
  // This Mac cannot run the official app, so no message may send the user there.
  const misleading = /update (your|the) (desktop )?app|update t3 code on (this|your)|download/i;

  await step("refuses to pair with a newer server and says why", async () => {
    await page.getByText("No computer connected").waitFor();
    disguise.become(ours + 1);
    const dialog = await addComputer(page, await pairingLink(north, disguise.origin));
    await dialog.getByText("Auf Rechner Nord läuft eine neuere T3-Code-Version, die Agent Remote noch nicht unterstützt.").waitFor();
    assert.doesNotMatch(await dialog.innerText(), misleading);
    await page.screenshot({ path: join(out, "versions-1-newer.png"), style: "input { visibility: hidden !important }" });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  });

  await step("asks to update that computer when its server is older", async () => {
    disguise.become(ours - 1);
    const dialog = await addComputer(page, await pairingLink(north, disguise.origin));
    await dialog.getByText("Update T3 Code on Rechner Nord to connect.").waitFor();
    assert.doesNotMatch(await dialog.innerText(), misleading);
    await page.screenshot({ path: join(out, "versions-2-older.png"), style: "input { visibility: hidden !important }" });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  });

  await step("keeps the other computer usable when a paired one moves on to a newer version", async () => {
    disguise.become(null);
    await pair(page, north, disguise.origin);
    await pair(page, south);
    await page.getByRole("button", { name: "List", exact: true }).click();
    await until("both computers", async () => (await page.getByText("Connected").count()) >= 2);
    disguise.become(ours + 1);
    await page.getByText("Client not supported").waitFor();
    // The hint only opens for a pointer that moves onto the status, and the list may still be moving underneath it.
    await until("the hint", async () => {
      await page.mouse.move(5, 5);
      await page.getByText("Client not supported").hover({ timeout: 2_000 });
      await page.getByText("die Agent Remote noch nicht unterstützt").waitFor({ timeout: 2_000 });
      return true;
    }, 15_000);
    assert.doesNotMatch(await page.getByRole("dialog").last().innerText(), misleading);
    await page.screenshot({ path: join(out, "versions-3-other-works.png") });
    await south.cli("environment", "name", "Rechner Süd im Büro");
    await page.getByText("Rechner Süd im Büro").first().waitFor();
  });

  await step("connects again once the versions fit", async () => {
    disguise.become(null);
    await page.getByRole("switch", { name: "Switch on Rechner Nord" }).click();
    await until("both computers", async () => (await page.getByText("Connected").count()) >= 2);
  });
});
