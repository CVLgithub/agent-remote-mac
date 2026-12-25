import { ipcMain, type IpcMainInvokeEvent, type IpcMainEvent, type BrowserWindow } from "electron";
import { APP_ORIGIN } from "../shared/app.ts";
import type { AppContext } from "./context.ts";

/** Only the top frame of the app's own window, showing the bundled UI, may talk to the main process. */
export function isTrustedSender(
  event: Pick<IpcMainInvokeEvent | IpcMainEvent, "sender" | "senderFrame">,
  window: BrowserWindow | null,
): boolean {
  if (window === null || window.isDestroyed()) return false;
  const frame = event.senderFrame;
  if (event.sender !== window.webContents || !frame || frame.parent !== null) return false;
  return frame.url === APP_ORIGIN || frame.url.startsWith(`${APP_ORIGIN}/`);
}

export function createHandle(window: () => BrowserWindow | null): AppContext["handle"] {
  return (channel, parse, handler) => {
    ipcMain.handle(channel, async (event, payload: unknown) => {
      if (!isTrustedSender(event, window())) throw new Error("Untrusted IPC sender.");
      return handler(parse(payload));
    });
  };
}
