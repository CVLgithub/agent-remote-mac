// Compile-time check: our bridge against the DesktopBridge of the pinned upstream release.
// A new required entry, or a changed signature, fails `npm run check:contract`.
import type { DesktopBridge, DesktopPreviewBridge } from "@t3tools/contracts";
import type { AgentRemoteBridge } from "../../src/preload/bridge.ts";

/** Left out on purpose. The UI treats the first one as "cannot be switched". */
type Omitted = "setLocalEnvironmentEnabled";

/** The parts of the preview bridge this client offers. The built-in browser is patched out. */
type Ported =
  | "forwardPort" | "stopPortForward" | "listPortForwards" | "sharesLoopback" | "onPortForwards"
  | "onTunnelAccessRequest" | "resolveTunnelAccess" | "setAnnotationTheme" | "setForwardedShortcuts"
  | "onPointerEvent" | "onOpenLink" | "onStateChange" | "onFindResult";

type Expected = Omit<DesktopBridge, Omitted | "preview"> & {
  readonly preview: Pick<DesktopPreviewBridge, Ported>;
};

declare const bridge: AgentRemoteBridge;
export const checked: Expected = bridge;
