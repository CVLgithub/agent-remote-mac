// Ports of a paired computer on this Mac's 127.0.0.1. Every connection rides a WebSocket of its own to that
// computer. It carries raw bytes, so pages keep their address, their live-reload sockets and their TLS.
import { randomUUID } from "node:crypto";
import * as net from "node:net";
import { createWebSocketStream } from "ws";
import { serialize } from "./storage.ts";
import { BROKEN_OFF, openTunnel } from "./tunnel.ts";

const LOOPBACK = "127.0.0.1";
const MAX_CONNECTIONS = 64;
const HALF_CLOSED_MS = 5_000;
const PROBE_TIMEOUT_MS = 13_000;
const FREE_PORT_ATTEMPTS = 8;
/** Set by the computer when it was reached and nothing listens on the port. */
const PORT_REFUSED_HEADER = "x-t3-tunnel-port-refused";

export interface PortForward {
  readonly environmentId: string;
  readonly remotePort: number;
  readonly localPort: number;
}

// The UI recognizes these two by name and puts them into the user's language. IPC only keeps "name: message".
export class LoopbackTunnelSameMachineError extends Error {
  override readonly name = "LoopbackTunnelSameMachineError";
}
export class LoopbackTunnelUnavailableError extends Error {
  override readonly name = "LoopbackTunnelUnavailableError";
}

const listen = (port: number, serve: (client: net.Socket) => void) =>
  new Promise<net.Server>((resolve, reject) => {
    const server = net.createServer({ allowHalfOpen: true, noDelay: true }, serve);
    server.maxConnections = MAX_CONNECTIONS;
    server.on("error", reject);
    server.listen({ port, host: LOOPBACK, exclusive: true }, () => resolve(server));
  });

const portOf = (server: net.Server) => (server.address() as net.AddressInfo).port;

const answers = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const probe = net.connect({ host, port, timeout: 1_000 });
    const settle = (yes: boolean) => () => {
      probe.destroy();
      resolve(yes);
    };
    probe.once("connect", settle(true)).once("error", settle(false)).once("timeout", settle(false));
  });

/**
 * Listens on `wanted`, or on a free port when a program on this Mac already uses it. macOS would hand out a port on
 * 127.0.0.1 that another program holds for all addresses, and `localhost` also means ::1, so both are asked first.
 */
async function listenNear(wanted: number, serve: (client: net.Socket) => void): Promise<net.Server> {
  if (!(await answers(LOOPBACK, wanted)) && !(await answers("::1", wanted))) {
    const server = await listen(wanted, serve).catch(() => null);
    if (server !== null) return server;
  }
  for (let attempt = 0; attempt < FREE_PORT_ATTEMPTS; attempt++) {
    const server = await listen(0, serve);
    if (!(await answers("::1", portOf(server)))) return server;
    server.close();
  }
  throw new Error("Auf diesem Mac ist kein freier Port zu finden.");
}

/**
 * Sends a random word through the tunnel to a port opened here for the purpose. If it arrives, the computer is this
 * very Mac, and a forward would only talk to itself. False only on proof that another computer was reached.
 */
async function leadsBackHere(tunnel: URL): Promise<boolean> {
  const word = randomUUID();
  let arrived = () => {};
  const probe = await listen(0, (client) => {
    let received = "";
    client.setEncoding("latin1").on("error", () => undefined);
    client.on("data", (data: string) => {
      received += data;
      if (received === word) arrived();
      if (received.length >= word.length) client.destroy();
    });
  });
  const socket = openTunnel(tunnel, portOf(probe));
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const unknown = () => reject(new LoopbackTunnelUnavailableError("The computer gave no clear answer."));
      timer = setTimeout(unknown, PROBE_TIMEOUT_MS);
      arrived = () => resolve(true);
      socket.on("open", () => socket.send(word));
      socket.on("unexpected-response", (_request, { headers }) =>
        headers[PORT_REFUSED_HEADER] === undefined ? unknown() : resolve(false),
      );
      // A program on the other computer took the connection.
      socket.on("message", () => resolve(false));
      socket.on("close", (code) => (code === BROKEN_OFF ? unknown() : resolve(false)));
      socket.on("error", unknown);
    });
  } finally {
    clearTimeout(timer);
    socket.terminate();
    probe.close();
  }
}

export function createPortForwards(
  access: (environmentId: string) => Promise<URL | null>,
  changed: (forwards: readonly PortForward[]) => void,
) {
  const active = new Map<string, { readonly forward: PortForward; readonly close: () => void }>();
  const inOrder = serialize();
  let closings = 0;

  const list = (): readonly PortForward[] => [...active.values()].map(({ forward }) => forward);
  const keyOf = (environmentId: string, remotePort: number) => `${remotePort} ${environmentId}`;

  const connect = async (client: net.Socket, environmentId: string, remotePort: number) => {
    const url = await access(environmentId);
    if (url === null || client.destroyed) return client.destroy();
    const socket = openTunnel(url, remotePort);
    const tunnel = createWebSocketStream(socket);
    socket.on("close", (code) => code === BROKEN_OFF && client.destroy());
    tunnel.on("error", () => client.destroy());
    client.on("close", () => tunnel.destroy());
    // The tunnel cannot pass on that one side is done. A client that only stopped sending still gets its answer, one
    // that is gone is noticed by the silence.
    client.on("end", () => client.setTimeout(HALF_CLOSED_MS, () => client.destroy()));
    client.pipe(tunnel, { end: false });
    tunnel.pipe(client, { end: false });
    tunnel.on("end", () => client.destroySoon());
  };

  const open = async (environmentId: string, remotePort: number) => {
    const clients = new Set<net.Socket>();
    const server = await listenNear(remotePort, (client) => {
      clients.add(client);
      client.on("error", () => client.destroy());
      client.on("close", () => clients.delete(client));
      void connect(client, environmentId, remotePort);
    });
    return {
      forward: { environmentId, remotePort, localPort: portOf(server) },
      close: () => {
        server.close();
        for (const client of clients) client.destroy();
      },
    };
  };

  const sharesLoopback = async (environmentId: string): Promise<boolean> => {
    const url = await access(environmentId);
    if (url === null) throw new LoopbackTunnelUnavailableError("The computer cannot be reached.");
    return leadsBackHere(url);
  };

  return {
    list,
    sharesLoopback,

    forward: (environmentId: string, remotePort: number): Promise<PortForward> => {
      // Taken now and not when its turn comes: the window may be gone by then.
      const before = closings;
      return inOrder(async () => {
        const key = keyOf(environmentId, remotePort);
        const existing = active.get(key);
        if (existing !== undefined) return existing.forward;
        if (remotePort < 1024) throw new Error("Ports unter 1024 leitet Agent Remote nicht weiter.");
        if (await sharesLoopback(environmentId)) {
          throw new LoopbackTunnelSameMachineError("The computer is this Mac.");
        }
        const opened = await open(environmentId, remotePort);
        if (closings !== before) {
          opened.close();
          throw new LoopbackTunnelUnavailableError("The window is gone.");
        }
        active.set(key, opened);
        changed(list());
        return opened.forward;
      });
    },

    stop: (environmentId: string, remotePort: number): void => {
      const key = keyOf(environmentId, remotePort);
      active.get(key)?.close();
      if (active.delete(key)) changed(list());
    },

    /** For when the UI is gone: nobody could grant new connections, or see and stop the old ones. */
    closeAll: (): void => {
      closings++;
      for (const { close } of active.values()) close();
      active.clear();
    },
  };
}
