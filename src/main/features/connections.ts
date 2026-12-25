import { app, dialog, safeStorage, session, type MessageBoxOptions } from "electron";
import * as path from "node:path";
import { Invoke } from "../../shared/channels.ts";
import { createCatalog } from "../catalog.ts";
import type { Feature } from "../context.ts";
import { concernsFrame, mayLoadInFrame } from "../frames.ts";
import { serialize } from "../storage.ts";
import { nothing, string } from "../validate.ts";

const MAX_CATALOG_LENGTH = 4 * 1024 * 1024;

let origins: () => ReadonlySet<string> = () => new Set();
/** Addresses of the paired computers, for features that check an address from the UI. */
export const pairedOrigins = (): ReadonlySet<string> => origins();

/**
 * Saved servers and their access tokens. The file only ever holds ciphertext whose key is in the
 * macOS keychain. Without the keychain nothing is stored, and the user is told.
 */
export const connections: Feature = ({ handle, userDataPath, window }) => {
  const inOrder = serialize();

  const ask = async (options: MessageBoxOptions): Promise<number> => {
    const parent = window();
    // A sheet on a window that is still hidden would never be seen.
    parent?.show();
    const settings = { type: "warning" as const, cancelId: 1, defaultId: 0, ...options };
    return (await (parent ? dialog.showMessageBox(parent, settings) : dialog.showMessageBox(settings))).response;
  };

  const catalog = createCatalog(
    path.join(userDataPath, "connections.json"),
    {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (data) => safeStorage.decryptString(data),
    },
    {
      locked: async () => {
        const choice = await ask({
          message: "Kein Zugriff auf den Schlüsselbund",
          detail:
            "Agent Remote verschlüsselt die Zugangsdaten deiner Rechner mit einem Schlüssel aus dem Schlüsselbund. " +
            "macOS hat den Zugriff darauf nicht erlaubt.\n\n" +
            "Schon gespeicherte Rechner bleiben unverändert erhalten. Starte die App neu und wähle in der Nachfrage " +
            "von macOS „Immer erlauben“. Bis dahin kann die App keine Rechner laden oder speichern.",
          buttons: ["Neu starten", "Ohne Rechner fortfahren"],
        });
        if (choice !== 0) return;
        // The key is read once per run, so only a restart asks for it again.
        app.relaunch();
        app.quit();
      },
      unreadable: async () => {
        const choice = await ask({
          message: "Die gespeicherten Rechner sind nicht lesbar",
          detail:
            "Die Datei ist beschädigt, oder der Schlüssel dazu fehlt im Schlüsselbund.\n\n" +
            "Mit „Neu koppeln“ startest du mit einer leeren Liste und koppelst deine Rechner noch einmal. Die alte " +
            "Datei bleibt verschlüsselt daneben liegen („connections.unreadable-…“). Mit „Beenden“ ändert sich nichts.",
          buttons: ["Neu koppeln", "Beenden"],
        });
        if (choice === 0) return true;
        app.quit();
        return false;
      },
      kept: (name) =>
        void ask({
          message: "Die Liste deiner Rechner wurde geleert",
          detail:
            "Diese Version kann die gespeicherte Liste nicht lesen. Bitte koppele deine Rechner neu.\n\n" +
            `Die alte Datei bleibt verschlüsselt erhalten: ${name}`,
          buttons: ["OK"],
          cancelId: 0,
        }).catch(() => undefined),
    },
  );

  origins = catalog.origins;
  handle(Invoke.getConnectionCatalog, nothing, () => inOrder(catalog.read));
  handle(Invoke.setConnectionCatalog, string(MAX_CATALOG_LENGTH), (value) => inOrder(() => catalog.write(value)));

  // The CSP cannot name the user's servers, so this decides what a frame may show and load: files and HTML previews
  // from a paired computer. Nothing foreign, not even a script or picture a preview asks for: this Chromium is old.
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (request, callback) => callback({ cancel: concernsFrame(request) && !mayLoadInFrame(request.url, pairedOrigins()) }),
  );
};
