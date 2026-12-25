import { app, BrowserWindow, dialog, safeStorage, session } from "electron";
import * as path from "node:path";
import { APP_NAME } from "../shared/app.ts";
import { Emit } from "../shared/channels.ts";
import type { AppContext, Feature } from "./context.ts";
import { connections } from "./features/connections.ts";
import { ports } from "./features/ports.ts";
import { settings } from "./features/settings.ts";
import { system } from "./features/system.ts";
import { createHandle } from "./ipc.ts";
import { menu } from "./menu.ts";
import { restrictPermissions } from "./permissions.ts";
import { registerSchemePrivileges, serveApp, webRoot } from "./protocol.ts";
import { createMainWindow } from "./window.ts";

const FEATURES: readonly Feature[] = [settings, connections, system, ports, menu];

app.setName(APP_NAME);
// Tests run beside an installed copy and must never see its data.
const override = process.env.AGENT_REMOTE_USER_DATA;
app.setPath("userData", override ? path.resolve(override) : path.join(app.getPath("appData"), APP_NAME));
registerSchemePrivileges();

let main: BrowserWindow | null = null;
const currentWindow = () => (main !== null && !main.isDestroyed() ? main : null);

async function openWindow(): Promise<void> {
  const window = await createMainWindow(app.getPath("userData"));
  main = window;
  window.on("focus", () => context.emit(Emit.notificationBadgeClear));
  window.on("closed", () => {
    if (main === window) main = null;
  });
}

const context: AppContext = {
  window: currentWindow,
  handle: createHandle(currentWindow),
  emit: (channel, payload) => currentWindow()?.webContents.send(channel, payload),
  onQuit: (dispose) => void app.on("will-quit", dispose),
  userDataPath: app.getPath("userData"),
};

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const window = currentWindow();
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  });
  app.on("activate", () => {
    if (app.isReady() && currentWindow() === null) void openWindow();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app
    .whenReady()
    .then(async () => {
      // Test machines on Linux have no keyring. The Mac app never ships this path: macOS always uses the keychain.
      if (process.platform === "linux" && override) safeStorage.setUsePlainTextEncryption(true);
      app.setAboutPanelOptions({
        applicationName: APP_NAME,
        applicationVersion: app.getVersion(),
        copyright:
          "Inoffizieller Client. Nicht mit T3 Tools, Inc. verbunden, von dort weder unterstützt noch gepflegt. " +
          "Enthält Code von T3 Tools Inc. unter der MIT-Lizenz.",
      });
      restrictPermissions(session.defaultSession);
      serveApp(webRoot(app.getAppPath()));
      for (const feature of FEATURES) feature(context);
      await openWindow();
    })
    .catch((error: unknown) => {
      if (override) {
        console.error(error);
        return app.exit(1);
      }
      dialog.showErrorBox(`${APP_NAME} konnte nicht starten`, error instanceof Error ? error.message : "Unbekannter Fehler");
      app.exit(1);
    });
}
