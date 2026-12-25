// A TCP forwarder on a loopback address. It stands in for one network path to a server and can be cut and restored.
import { connect, createServer } from "node:net";

export async function startForwarder({ target, host = "127.0.0.1", port = 0 }) {
  const sockets = new Set();
  let accepted = 0;
  const open = (listenPort) =>
    new Promise((resolve, reject) => {
      const server = createServer((client) => {
        accepted++;
        const upstream = connect(target.port, target.host);
        for (const [socket, other] of [[client, upstream], [upstream, client]]) {
          sockets.add(socket);
          socket.setNoDelay(true);
          socket.on("error", () => other.destroy());
          socket.on("close", () => (sockets.delete(socket), other.destroy()));
          socket.pipe(other);
        }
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
    /** Connections accepted so far; a new one means the app tried this path. */
    accepted: () => accepted,
    /** The path is gone: open connections break and new ones are refused. */
    cut,
    /** The path stays open but goes silent, as after sleep or a network change: no byte passes, no error either. */
    freeze: () => sockets.forEach((socket) => (socket.unpipe(), socket.pause())),
    restore: async () => (server ??= await open(bound)),
    stop: cut,
  };
}
