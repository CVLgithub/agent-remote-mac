import type { Session } from "electron";
import { systemPreferences } from "electron";
import { APP_ORIGIN } from "../shared/app.ts";

const ALLOWED = new Set(["notifications", "clipboard-sanitized-write", "clipboard-read", "fullscreen"]);

const isApp = (origin: string) => origin === APP_ORIGIN || origin.startsWith(`${APP_ORIGIN}/`);

/** Grants the bundled UI what it needs and nothing to any other origin. */
export function restrictPermissions(session: Session): void {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    if (!isApp(details.requestingUrl) || !details.isMainFrame) return callback(false);
    if (permission !== "media") return callback(ALLOWED.has(permission));
    const types = "mediaTypes" in details ? details.mediaTypes : undefined;
    if (types?.length !== 1 || types[0] !== "audio") return callback(false);
    if (process.platform !== "darwin") return callback(true);
    systemPreferences.askForMediaAccess("microphone").then(callback, () => callback(false));
  });
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => {
    if (!isApp(requestingOrigin) || !details.isMainFrame) return false;
    return permission === "media" ? details.mediaType === "audio" : ALLOWED.has(permission);
  });
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler(null);
}
