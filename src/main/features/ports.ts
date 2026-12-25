import { Invoke } from "../../shared/channels.ts";
import type { Feature } from "../context.ts";
import { integer, nothing, nullable, object, string } from "../validate.ts";

const environmentId = string(200);
const port = integer(1, 65_535);

/** Placeholder until the forwarder lands: the UI shows the error text and stays usable. */
export const ports: Feature = ({ handle }) => {
  handle(Invoke.forwardPort, object({ environmentId, remotePort: port }), () => {
    throw new Error("Port forwarding is not part of this build yet.");
  });
  handle(Invoke.stopPortForward, object({ environmentId, remotePort: port }), () => {});
  handle(Invoke.listPortForwards, nothing, () => []);
  handle(Invoke.sharesLoopback, object({ environmentId }), () => false);
  handle(Invoke.resolveTunnelAccess, object({ requestId: string(200), url: nullable(string(16_384)) }), () => {});
};
