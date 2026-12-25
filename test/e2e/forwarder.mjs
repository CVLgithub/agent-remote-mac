// A TCP forwarder on a loopback address. It stands in for one network path to a server and can be cut and restored.
import { connect, createServer } from "node:net";

/** `rewrite` may change the first bytes of a connection on their way to the server, for example the request line. */
export async function startForwarder({ target, host = "127.0.0.1", port = 0, rewrite = (head) => head }) {
  const sockets = new Set();
  let attempts = 0;
  let refusing = false;
  const open = (listenPort) =>
    new Promise((resolve, reject) => {
      const server = createServer((client) => {
        attempts++;
        if (refusing) return client.on("error", () => undefined).destroy();
        const upstream = connect(target.port, target.host);
        for (const [socket, other] of [[client, upstream], [upstream, client]]) {
          sockets.add(socket);
          socket.setNoDelay(true);
          socket.on("error", () => other.destroy());
          socket.on("close", () => (sockets.delete(socket), other.destroy()));
        }
        client.once("data", (head) => (upstream.write(rewrite(head)), client.pipe(upstream)));
        upstream.pipe(client);
      });
      server.once("error", reject);
      server.listen(listenPort, host, () => resolve(server));
    });
  let server = await open(port);
  const { port: bound } = server.address();
  const cut = async () => {
    if (server === null) return;
    const closed = new Promise((resolve) => server.close(resolve));
    for (const socket of sockets) socket.destroy();
    await closed;
    server = null;
  };
  return {
    host, port: bound, origin: `http://${host}:${bound}`,
    /** How often the app has tried this path so far. */
    attempts: () => attempts,
    /** The path is gone: open connections break and new ones are refused. */
    cut,
    /** As if the server had stopped: open connections break and new ones end at once, but still count as attempts. */
    refuse: () => {
      refusing = true;
      for (const socket of sockets) socket.destroy();
    },
    /** The path stays open but goes silent, as after sleep or a network change: no byte passes, no error either. */
    freeze: () => sockets.forEach((socket) => (socket.unpipe(), socket.pause())),
    restore: async () => {
      refusing = false;
      server ??= await open(bound);
    },
    stop: cut,
  };
}
