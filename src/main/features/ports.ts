import { app } from "electron";
import { Emit, Invoke } from "../../shared/channels.ts";
import type { Feature } from "../context.ts";
import { createPortForwards } from "../port-forwards.ts";
import { createTunnelAccess } from "../tunnel.ts";
import { integer, nothing, nullable, object, string } from "../validate.ts";
import { pairedOrigins } from "./connections.ts";

const environmentId = string(200);
const port = object({ environmentId, remotePort: integer(1, 65_535) });

/** Ports of the paired computers on this Mac's own localhost, until stopped or the window is gone. */
export const ports: Feature = ({ emit, handle, onQuit }) => {
  const access = createTunnelAccess((request) => emit(Emit.tunnelAccessRequest, request), pairedOrigins);
  const forwards = createPortForwards(access.request, (list) => emit(Emit.portForwards, list));

  handle(Invoke.forwardPort, port, (input) => forwards.forward(input.environmentId, input.remotePort));
  handle(Invoke.stopPortForward, port, (input) => forwards.stop(input.environmentId, input.remotePort));
  handle(Invoke.listPortForwards, nothing, forwards.list);
  handle(Invoke.sharesLoopback, object({ environmentId }), (input) => forwards.sharesLoopback(input.environmentId));
  handle(Invoke.resolveTunnelAccess, object({ requestId: string(200), url: nullable(string(16_384)) }), (input) =>
    access.answer(input.requestId, input.url),
  );

  const closeAll = () => {
    forwards.closeAll();
    access.cancel();
  };
  onQuit(closeAll);
  app.on("browser-window-created", (_event, window) => {
    window.on("closed", closeAll);
    // A new page, for example after a reload. Moving around inside the UI is no navigation in this sense.
    window.webContents.on("did-navigate", closeAll);
    window.webContents.on("render-process-gone", closeAll);
  });
};
