import { app, Menu, shell } from "electron";
import { APP_NAME, RELEASES_URL } from "../shared/app.ts";
import { Emit } from "../shared/channels.ts";
import type { Feature } from "./context.ts";
import { devToolsAllowed } from "./window.ts";

/** German system menu. Its own entries reach the UI as the action names upstream uses. */
export const menu: Feature = ({ emit }) => {
  const action = (label: string, name: string, accelerator?: string): Electron.MenuItemConstructorOptions => ({
    label,
    ...(accelerator === undefined ? {} : { accelerator }),
    click: () => emit(Emit.menuAction, name),
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: APP_NAME,
        submenu: [
          { label: `Über ${APP_NAME}`, click: () => app.showAboutPanel() },
          { label: "Neue Version suchen …", click: () => void shell.openExternal(RELEASES_URL) },
          { type: "separator" },
          action("Einstellungen …", "open-settings", "Cmd+,"),
          { type: "separator" },
          { role: "hide", label: `${APP_NAME} ausblenden` },
          { role: "hideOthers", label: "Andere ausblenden" },
          { role: "unhide", label: "Alle einblenden" },
          { type: "separator" },
          { role: "quit", label: `${APP_NAME} beenden` },
        ],
      },
      {
        label: "Bearbeiten",
        submenu: [
          { role: "undo", label: "Widerrufen" },
          { role: "redo", label: "Wiederholen" },
          { type: "separator" },
          { role: "cut", label: "Ausschneiden" },
          { role: "copy", label: "Kopieren" },
          { role: "paste", label: "Einsetzen" },
          { role: "pasteAndMatchStyle", label: "Ohne Format einsetzen" },
          { role: "selectAll", label: "Alles auswählen" },
        ],
      },
      {
        label: "Darstellung",
        submenu: [
          { role: "reload", label: "Neu laden" },
          { type: "separator" },
          { role: "resetZoom", label: "Originalgröße" },
          { role: "zoomIn", label: "Vergrößern" },
          { role: "zoomOut", label: "Verkleinern" },
          { type: "separator" },
          { role: "togglefullscreen", label: "Vollbild" },
          ...(devToolsAllowed() ? [{ role: "toggleDevTools" as const, label: "Entwicklerwerkzeuge" }] : []),
        ],
      },
      {
        label: "Fenster",
        role: "windowMenu",
        submenu: [
          { role: "minimize", label: "Im Dock ablegen" },
          { role: "zoom", label: "Zoomen" },
          { role: "close", label: "Schließen" },
          { type: "separator" },
          { role: "front", label: "Alle nach vorne bringen" },
        ],
      },
    ]),
  );
};
