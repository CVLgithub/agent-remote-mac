import { app, Menu, shell } from "electron";
import { APP_NAME, RELEASES_URL } from "../shared/app.ts";
import { Emit } from "../shared/channels.ts";
import type { Feature } from "./context.ts";
import { devToolsAllowed, zoom } from "./window.ts";

/** German system menu. */
export const menu: Feature = ({ emit, window, showWindow }) => {
  const openSettings = async () => {
    const wasOpen = window() !== null;
    await showWindow("/settings/general");
    if (wasOpen) emit(Emit.menuAction, "open-settings");
  };
  const zoomItem = (label: string, accelerator: string, step: number | null): Electron.MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => zoom(window(), step),
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: APP_NAME,
        submenu: [
          { label: `Über ${APP_NAME}`, click: () => app.showAboutPanel() },
          { label: "Neue Version suchen …", click: () => void shell.openExternal(RELEASES_URL) },
          { type: "separator" },
          { label: "Einstellungen …", accelerator: "Cmd+,", click: () => void openSettings().catch(() => undefined) },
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
          zoomItem("Originalgröße", "CmdOrCtrl+0", null),
          zoomItem("Vergrößern", "CmdOrCtrl+Plus", 0.5),
          zoomItem("Verkleinern", "CmdOrCtrl+-", -0.5),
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
          // Without ⌘W: that closes a panel or terminal of the UI, and once none is left it must not take the window,
          // its notifications and its forwarded ports along.
          { label: "Fenster schließen", click: () => window()?.close() },
          { type: "separator" },
          { role: "front", label: "Alle nach vorne bringen" },
        ],
      },
    ]),
  );
};
