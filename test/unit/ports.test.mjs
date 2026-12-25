// Port forwarding against a stand-in for the computer's tunnel, over real sockets on loopback.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as http from "node:http";
import * as net from "node:net";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocketServer } from "ws";
import { load } from "./load.mjs";

const { createTunnelAccess, tunnelUrl } = await load("src/main/tunnel.ts");
const { createPortForwards } = await load("src/main/port-forwards.ts");

const listen = (server, options = { port: 0, host: "127.0.0.1" }) =>
  new Promise((resolve, reject) => server.once("error", reject).listen(options, () => resolve(server.address().port)));
const freePort = async () => {
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
};
const connects = (port, host = "127.0.0.1") =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.once("connect", () => (socket.destroy(), resolve(true))).once("error", () => resolve(false));
  });
/** Everything the port sends back for `data`, until it closes. */
const exchange = (port, data, { end = false } = {}) =>
  new Promise((resolve) => {
    const chunks = [];
    const socket = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true }, () => (end ? socket.end(data) : socket.write(data)));
    socket.on("data", (chunk) => chunks.push(chunk)).on("error", () => undefined);
    socket.on("end", () => socket.end()).on("close", () => resolve(Buffer.concat(chunks)));
  });

/**
 * A computer as the app sees it. `ports` maps its port numbers to servers of this test, so its loopback differs from
 * the one of this machine, as on a real second computer. Without `ports` it is this machine.
 */
async function computer(t, ports) {
  const server = http.createServer();
  const sockets = new WebSocketServer({ server, verifyClient: ({ req }, answer) => {
    const url = new URL(req.url, "http://x");
    const port = Number(url.searchParams.get("port"));
    const target = ports === undefined ? port : ports.get(port);
    if (url.pathname !== "/api/preview/tunnel" || url.searchParams.get("wsTicket") !== "ticket") return answer(false, 401);
    const upstream = net.connect(target ?? 1, "127.0.0.1");
    upstream.once("connect", () => ((req.upstream = upstream), answer(true)));
    upstream.once("error", () => answer(false, 404, "", { "x-t3-tunnel-port-refused": "1" }));
  } });
  const tunnels = new Set();
  sockets.on("connection", (socket, { upstream }) => {
    tunnels.add(socket);
    // Waits for the reader, as a T3 server does.
    upstream.on("data", (data) => (upstream.pause(), socket.send(data, () => upstream.resume())));
    upstream.on("close", () => socket.close(1000));
    upstream.on("error", () => undefined);
    socket.on("message", (data) => upstream.write(data));
    socket.on("close", () => (tunnels.delete(socket), upstream.destroy()));
  });
  const port = await listen(server);
  t.after(() => (sockets.close(), server.closeAllConnections(), server.close(), tunnels.forEach((socket) => socket.terminate())));
  return { tunnels, url: new URL(`ws://127.0.0.1:${port}/api/preview/tunnel?wsTicket=ticket`), stop: () => server.close() };
}

async function forwarding(t, ports) {
  const remote = await computer(t, ports);
  const seen = [];
  const forwards = createPortForwards(async () => remote.url, (list) => seen.push(list));
  t.after(() => forwards.closeAll());
  return { remote, forwards, seen };
}

/** A dev server on the other computer. */
async function devServer(t, handler) {
  const server = http.createServer(handler);
  const port = await listen(server);
  t.after(() => (server.closeAllConnections(), server.close()));
  return port;
}

test("only the tunnel of a paired computer is accepted", () => {
  const paired = new Set(["http://127.0.0.1:4000", "https://rechner.example"]);
  assert.equal(tunnelUrl("ws://127.0.0.1:4000/api/preview/tunnel?wsTicket=x", paired).host, "127.0.0.1:4000");
  assert.equal(tunnelUrl("wss://rechner.example/api/preview/tunnel?wsTicket=x", paired).host, "rechner.example");
  assert.equal(tunnelUrl("wss://rechner.example:443/api/preview/tunnel", paired).host, "rechner.example");
  for (const bad of [
    null, "", "nonsense", "http://127.0.0.1:4000/api/preview/tunnel", "https://rechner.example/api/preview/tunnel",
    "ws://rechner.example/api/preview/tunnel", "wss://127.0.0.1:4000/api/preview/tunnel", "ws://127.0.0.1:4001/api/preview/tunnel",
    "wss://rechner.example.evil.example/api/preview/tunnel", "wss://rechner.example@evil.example/api/preview/tunnel",
    "wss://x:y@rechner.example/api/preview/tunnel", "wss://rechner.example/api/other", "wss://rechner.example/", "file:///etc/passwd",
  ]) assert.equal(tunnelUrl(bad, paired), null, String(bad));
});

test("the UI grants every connection, within a time limit, and nothing of the address is logged", async (t) => {
  const warnings = t.mock.method(console, "warn", () => undefined).mock;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const asked = [];
  const access = createTunnelAccess((request) => asked.push(request), () => new Set(["http://127.0.0.1:4000"]));
  const [granted, foreign, gone, late, cancelled] = ["a", "b", "c", "d", "e"].map((id) => access.request(id));
  assert.deepEqual(asked.map(({ environmentId }) => environmentId), ["a", "b", "c", "d", "e"]);
  assert.equal(new Set(asked.map(({ requestId }) => requestId)).size, 5);
  access.answer(asked[0].requestId, "ws://127.0.0.1:4000/api/preview/tunnel?wsTicket=secret");
  access.answer(asked[1].requestId, "ws://evil.example/api/preview/tunnel?wsTicket=secret");
  access.answer(asked[2].requestId, null);
  access.answer("tunnel-99", null);
  assert.equal((await granted).searchParams.get("wsTicket"), "secret");
  assert.equal(await foreign, null);
  assert.equal(await gone, null);
  assert.equal(warnings.callCount(), 1);
  assert.doesNotMatch(String(warnings.calls[0].arguments), /secret|evil|ws:/);
  t.mock.timers.tick(15_000);
  assert.equal(await late, null);
  assert.equal(await cancelled, null);
  const open = access.request("f");
  access.cancel();
  assert.equal(await open, null);
});

test("a forwarded port answers like the original", async (t) => {
  const big = randomBytes(8 * 1024 * 1024);
  const target = await devServer(t, async (request, response) => {
    if (request.url === "/big") return void response.end(big);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    response.end(`${request.method} ${request.headers.host} ${Buffer.concat(chunks).length}`);
  });
  const wanted = await freePort();
  const { remote, forwards, seen } = await forwarding(t, new Map([[wanted, target]]));
  const forward = await forwards.forward("env", wanted);
  assert.deepEqual(forward, { environmentId: "env", remotePort: wanted, localPort: wanted });
  assert.deepEqual(await forwards.forward("env", wanted), forward, "asking again changes nothing");
  assert.deepEqual(forwards.list(), [forward]);
  assert.deepEqual(seen, [[forward]]);

  const url = `http://127.0.0.1:${wanted}`;
  assert.equal(await (await fetch(url)).text(), `GET 127.0.0.1:${wanted} 0`);
  assert.deepEqual(Buffer.from(await (await fetch(`${url}/big`)).arrayBuffer()), big);
  assert.equal(await (await fetch(url, { method: "POST", body: big })).text(), `POST 127.0.0.1:${wanted} ${big.length}`);
  const many = await Promise.all(Array.from({ length: 40 }, async () => (await fetch(`${url}/big`)).arrayBuffer()));
  assert.ok(many.every((body) => body.byteLength === big.length));

  assert.equal(await connects(wanted, "::1"), false);
  forwards.stop("env", wanted);
  assert.equal(await connects(wanted), false);
  assert.deepEqual(seen.at(-1), []);
  await sleep(50);
  assert.equal(remote.tunnels.size, 0, "a stopped forward leaves no connection");
});

test("only loopback is bound, never all addresses", async (t) => {
  const wanted = await freePort();
  const { forwards } = await forwarding(t, new Map([[wanted, 1]]));
  const bound = [];
  const original = net.Server.prototype.listen;
  t.mock.method(net.Server.prototype, "listen", function (options, ...rest) {
    bound.push(options.host);
    return original.call(this, options, ...rest);
  });
  await forwards.forward("env", wanted);
  assert.ok(bound.length >= 2);
  assert.deepEqual([...new Set(bound)], ["127.0.0.1"]);
});

test("a port that is taken here moves to a free one, on IPv6 as well", async (t) => {
  for (const host of ["127.0.0.1", "::1", "0.0.0.0", "::"]) {
    const local = net.createServer((socket) => socket.on("error", () => undefined).end("local"));
    let taken;
    try {
      taken = await listen(local, { port: 0, host });
    } catch {
      continue; // No IPv6 on this machine.
    }
    const target = await devServer(t, (_request, response) => response.end("remote"));
    const { forwards } = await forwarding(t, new Map([[taken, target]]));
    const { localPort } = await forwards.forward("env", taken);
    assert.notEqual(localPort, taken, host);
    assert.equal(await (await fetch(`http://127.0.0.1:${localPort}`)).text(), "remote", host);
    forwards.closeAll();
    local.close();
  }
});

test("a computer that is this one, or that cannot be reached, is told apart by name", async (t) => {
  const port = await freePort();
  const here = await forwarding(t);
  assert.equal(await here.forwards.sharesLoopback("env"), true);
  // The form that reaches the UI through IPC.
  const failure = (forwards) => forwards.forward("env", port).then(() => "forwarded", String);
  assert.match(await failure(here.forwards), /^LoopbackTunnelSameMachineError: /);
  assert.equal(await connects(port), false);

  const there = await forwarding(t, new Map());
  assert.equal(await there.forwards.sharesLoopback("env"), false);

  const unknown = [
    createPortForwards(async () => null, () => undefined),
    // Reached, but not a word about the port: a proxy, an old server, an expired ticket.
    createPortForwards(async () => new URL("?wsTicket=old", there.remote.url), () => undefined),
    createPortForwards(async () => new URL(`ws://127.0.0.1:${await freePort()}/api/preview/tunnel?wsTicket=ticket`), () => undefined),
  ];
  for (const forwards of unknown) {
    const text = await failure(forwards);
    assert.match(text, /^LoopbackTunnelUnavailableError: /);
    assert.doesNotMatch(text, /ticket|127\.0|ws:/i);
    await assert.rejects(forwards.sharesLoopback("env"), { name: "LoopbackTunnelUnavailableError" });
  }
});

test("another program on the probed port is no proof of the same computer", async (t) => {
  const greeter = net.createServer((socket) => socket.on("error", () => undefined).end("hello"));
  const port = await listen(greeter);
  t.after(() => greeter.close());
  const ports = { get: () => port };
  assert.equal(await (await forwarding(t, ports)).forwards.sharesLoopback("env"), false);
});

test("privileged ports are refused in words the user can read", async (t) => {
  const { forwards } = await forwarding(t, new Map());
  for (const port of [22, 80, 1023]) await assert.rejects(forwards.forward("env", port), { name: "Error", message: /unter 1024/ });
  assert.deepEqual(forwards.list(), []);
});

test("nothing listens on the other side: the connection ends, the forward stays", async (t) => {
  const wanted = await freePort();
  const ports = new Map();
  const { forwards } = await forwarding(t, ports);
  await forwards.forward("env", wanted);
  assert.equal((await exchange(wanted, "x")).length, 0);
  ports.set(wanted, await devServer(t, (_request, response) => response.end("now")));
  assert.equal(await (await fetch(`http://127.0.0.1:${wanted}`)).text(), "now");
});

test("half-closed connections get their answer, and broken ones end at once", async (t) => {
  const slow = net.createServer((socket) => socket.once("data", () => setTimeout(() => socket.end("answer"), 300)));
  const target = await listen(slow);
  const silent = net.createServer(() => undefined);
  const silentTarget = await listen(silent);
  t.after(() => (slow.close(), silent.close()));
  const [wanted, quiet] = [await freePort(), await freePort()];
  const { remote, forwards } = await forwarding(t, new Map([[wanted, target], [quiet, silentTarget]]));
  await forwards.forward("env", wanted);
  await forwards.forward("env", quiet);
  assert.equal(String(await exchange(wanted, "question", { end: true })), "answer");
  const broken = exchange(quiet, "question");
  while (remote.tunnels.size === 0) await sleep(10);
  remote.tunnels.forEach((socket) => socket.terminate());
  assert.equal((await broken).length, 0);
});

test("a slow reader slows the sender down instead of filling the memory", async (t) => {
  let sent = 0;
  const target = await devServer(t, (_request, response) => {
    const chunk = Buffer.alloc(256 * 1024);
    const push = () => {
      do sent += chunk.length;
      while (response.write(chunk));
      response.once("drain", push);
    };
    push();
  });
  const wanted = await freePort();
  const { forwards } = await forwarding(t, new Map([[wanted, target]]));
  await forwards.forward("env", wanted);
  // Never reads the endless answer.
  const socket = net.connect(wanted, "127.0.0.1", () => socket.write("GET / HTTP/1.1\r\nhost: x\r\n\r\n"));
  t.after(() => socket.destroy());
  await sleep(700);
  const before = sent;
  await sleep(300);
  assert.ok(before > 0);
  assert.equal(sent, before, "the sender has to wait");
  assert.ok(sent < 64 * 1024 * 1024, `${sent} bytes are on their way`);
});

test("at most 64 connections per port", async (t) => {
  const silent = net.createServer((socket) => socket.on("error", () => undefined));
  const target = await listen(silent);
  t.after(() => silent.close());
  const wanted = await freePort();
  const { remote, forwards } = await forwarding(t, new Map([[wanted, target]]));
  await forwards.forward("env", wanted);
  let closed = 0;
  const sockets = Array.from({ length: 70 }, () => net.connect(wanted, "127.0.0.1").on("close", () => closed++).on("error", () => undefined));
  t.after(() => sockets.forEach((socket) => socket.destroy()));
  while (remote.tunnels.size < 64) await sleep(10);
  await sleep(100);
  assert.equal(remote.tunnels.size, 64);
  assert.equal(closed, 6);
});

test("when the window is gone, every port is closed, also one that is just being opened", async (t) => {
  const [first, second] = [await freePort(), await freePort()];
  const { forwards } = await forwarding(t, new Map([[first, 1], [second, 1]]));
  await forwards.forward("env", first);
  const opening = forwards.forward("env", second);
  await sleep(1);
  forwards.closeAll();
  await assert.rejects(opening, { name: "LoopbackTunnelUnavailableError" });
  assert.deepEqual(forwards.list(), []);
  assert.deepEqual([await connects(first), await connects(second)], [false, false]);
});

test("a forward that waited its turn does not open once the window is gone", async (t) => {
  const local = [await freePort(), await freePort()];
  let grant;
  const forwards = createPortForwards(() => new Promise((resolve) => (grant = resolve)), () => undefined);
  t.after(() => forwards.closeAll());
  const waiting = local.map((port) => assert.rejects(forwards.forward("demo", port)));
  while (!grant) await sleep(5);
  const remote = await computer(t, new Map());
  forwards.closeAll();
  const first = grant;
  first(remote.url);
  while (grant === first) await sleep(5);
  grant(remote.url);
  await Promise.all(waiting);
  assert.deepEqual(forwards.list(), []);
  for (const port of local) assert.equal(await connects(port), false);
});
