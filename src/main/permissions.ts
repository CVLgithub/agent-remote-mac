import type { Session } from "electron";
import { BrowserWindow, dialog, shell, systemPreferences } from "electron";
import { APP_ORIGIN } from "../shared/app.ts";

export const SETTINGS_PANES: Readonly<Record<string, string>> = {
  microphone: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  notifications: "x-apple.systempreferences:com.apple.preference.notifications",
};

const ALLOWED = new Set(["notifications", "clipboard-sanitized-write", "clipboard-read", "fullscreen"]);

const isApp = (origin: string) => origin === APP_ORIGIN || origin.startsWith(`${APP_ORIGIN}/`);

let explaining = false;

/** The UI only knows that the microphone is blocked, not where on a Mac to allow it. */
async function explainBlockedMicrophone(): Promise<void> {
  const window = BrowserWindow.getAllWindows()[0];
  if (window === undefined || explaining) return;
  explaining = true;
  try {
    const { response } = await dialog.showMessageBox(window, {
      type: "warning",
      message: "Kein Zugriff auf das Mikrofon",
      detail:
        "Für die Spracheingabe muss macOS Agent Remote das Mikrofon erlauben: Systemeinstellungen → Sicherheit & " +
        "Datenschutz → Datenschutz → Mikrofon. Setze dort das Häkchen bei Agent Remote und starte die App neu.",
      buttons: ["Systemeinstellungen öffnen", "Abbrechen"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) await shell.openExternal(SETTINGS_PANES.microphone!);
  } finally {
    explaining = false;
  }
}

async function mayRecord(): Promise<boolean> {
  if (process.platform !== "darwin") return true;
  // macOS asks once. After a "no" it stays silent, and only its settings can change the answer.
  if (["denied", "restricted"].includes(systemPreferences.getMediaAccessStatus("microphone"))) {
    explainBlockedMicrophone().catch(() => undefined);
    return false;
  }
  return systemPreferences.askForMediaAccess("microphone");
}

/** Grants the bundled UI what it needs and nothing to any other origin. */
export function restrictPermissions(session: Session): void {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    if (!isApp(details.requestingUrl) || !details.isMainFrame) return callback(false);
    if (permission !== "media") return callback(ALLOWED.has(permission));
    const types = "mediaTypes" in details ? details.mediaTypes : undefined;
    if (types?.length !== 1 || types[0] !== "audio") return callback(false);
    mayRecord().then(callback, () => callback(false));
  });
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => {
    if (!isApp(requestingOrigin) || !details.isMainFrame) return false;
    if (permission !== "media") return ALLOWED.has(permission);
    // For the microphone, Electron 32 passes a frame off as the page around it. Only this field names the frame.
    return details.mediaType === "audio" && isApp(details.securityOrigin ?? "");
  });
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler(null);
}
