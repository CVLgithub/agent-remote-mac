// The way to a port on a paired computer: one WebSocket per connection, opened by the main process. `ws` and not the
// WebSocket of Node 20: that one hides why a handshake was refused and cannot slow the sender down.
import type { ClientOptions } from "ws";
import { WebSocket } from "ws";

const ACCESS_TIMEOUT_MS = 15_000;
const CONNECT_TIMEOUT_MS = 10_000;
const TUNNEL_PATH = "/api/preview/tunnel";

/** The code `ws` reports when a connection broke off instead of being closed. */
export const BROKEN_OFF = 1006;

/**
 * The tunnel address the UI answered with, or null when it is not the tunnel of a paired computer. It holds a
 * ticket, so neither it nor a part of it may end up in a log or an error.
 */
export function tunnelUrl(value: string | null, paired: ReadonlySet<string>): URL | null {
  if (value === null || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "ws:" && url.protocol !== "wss:") return null;
  if (url.username !== "" || url.password !== "" || url.pathname !== TUNNEL_PATH) return null;
  return paired.has(`${url.protocol === "wss:" ? "https:" : "http:"}//${url.host}`) ? url : null;
}

/** Only the UI holds the credentials and knows which route is in use, so it is asked once per connection. */
export function createTunnelAccess(
  ask: (request: { requestId: string; environmentId: string }) => void,
  paired: () => ReadonlySet<string>,
) {
  const pending = new Map<string, (url: URL | null) => void>();
  let requests = 0;
  return {
    request: (environmentId: string): Promise<URL | null> =>
      new Promise((resolve) => {
        const requestId = `tunnel-${requests++}`;
        const settle = (url: URL | null) => {
          clearTimeout(timer);
          pending.delete(requestId);
          resolve(url);
        };
        const timer = setTimeout(() => settle(null), ACCESS_TIMEOUT_MS);
        pending.set(requestId, settle);
        ask({ requestId, environmentId });
      }),
    /** The UI's answer. Null: the computer cannot be reached. */
    answer: (requestId: string, value: string | null): void => {
      const settle = pending.get(requestId);
      if (settle === undefined) return;
      const url = tunnelUrl(value, paired());
      if (value !== null && url === null) console.warn("Refused a tunnel that does not lead to a paired computer.");
      settle(url);
    },
    cancel: (): void => pending.forEach((settle) => settle(null)),
  };
}

/** One connection to `port` on the computer's own loopback. */
export function openTunnel(tunnel: URL, port: number): WebSocket {
  const url = new URL(tunnel);
  url.searchParams.set("port", String(port));
  const options: ClientOptions & { keepAlive: boolean; keepAliveInitialDelay: number } = {
    handshakeTimeout: CONNECT_TIMEOUT_MS,
    perMessageDeflate: false,
    // `ws` hands these to `net.connect`. Without them a page would not notice that its connection died in the Mac's sleep.
    keepAlive: true,
    keepAliveInitialDelay: 30_000,
  };
  return new WebSocket(url, options);
}
