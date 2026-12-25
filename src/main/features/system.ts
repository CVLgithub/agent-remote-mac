import { app, clipboard, dialog, Menu, nativeImage, nativeTheme, powerMonitor, shell, systemPreferences } from "electron";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Emit, Invoke } from "../../shared/channels.ts";
import type { AppContext, Feature } from "../context.ts";
import { externalUrl } from "../links.ts";
import { bytes, integer, InvalidInputError, nothing, nullable, object, oneOf, record, string } from "../validate.ts";

const SETTINGS_PANES: Readonly<Record<string, string>> = {
  microphone: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  notifications: "x-apple.systempreferences:com.apple.preference.notifications",
};

const MAX_THEME_FILES = 20;
const MAX_THEME_FILE_BYTES = 1024 * 1024;

interface MenuItemInput {
  readonly id: string;
  readonly label: string;
  readonly disabled: boolean;
  readonly children: readonly MenuItemInput[];
}

const menuItems = (value: unknown, depth = 0): readonly MenuItemInput[] => {
  if (!Array.isArray(value) || value.length > 200 || depth > 4) throw new InvalidInputError("menu items");
  return value.map((entry) => {
    const item = record(entry);
    return {
      id: string(1000)(item.id),
      label: string(1000)(item.label),
      disabled: item.disabled === true,
      children: item.children === undefined ? [] : menuItems(item.children, depth + 1),
    };
  });
};

function showContextMenu(context: AppContext, items: readonly MenuItemInput[]): Promise<string | null> {
  return new Promise((resolve) => {
    let chosen: string | null = null;
    const build = (entries: readonly MenuItemInput[]): Electron.MenuItemConstructorOptions[] =>
      entries.map((item) => ({
        label: item.label,
        enabled: !item.disabled,
        ...(item.children.length > 0
          ? { submenu: build(item.children) }
          : { click: () => void (chosen = item.id) }),
      }));
    const window = context.window();
    if (window === null) return resolve(null);
    // The click handler can run after the close callback.
    Menu.buildFromTemplate(build(items)).popup({
      window,
      callback: () => setImmediate(() => resolve(chosen)),
    });
  });
}

/** Everything the UI asks of the desktop that is not a connection, a notification or a port. */
export const system: Feature = (context) => {
  const { emit, handle } = context;

  handle(Invoke.openExternal, string(16_384), async (value) => {
    const url = externalUrl(value);
    if (url === null) return false;
    await shell.openExternal(url);
    return true;
  });

  handle(Invoke.openSystemSettings, string(100), async (pane) => {
    const url = SETTINGS_PANES[pane];
    if (url === undefined || process.platform !== "darwin") return false;
    await shell.openExternal(url);
    return true;
  });

  handle(Invoke.checkSystemPermission, string(100), (pane) =>
    pane === "microphone" && process.platform === "darwin"
      ? systemPreferences.getMediaAccessStatus("microphone") === "granted"
      : false,
  );

  handle(Invoke.setTheme, oneOf("light", "dark", "system"), (theme) => {
    nativeTheme.themeSource = theme;
  });

  handle(Invoke.revealWindow, nothing, () => {
    const window = context.window();
    if (window === null) return;
    if (window.isMinimized()) window.restore();
    window.show();
    app.focus({ steal: true });
    window.focus();
  });

  handle(Invoke.pasteAsText, nothing, () => context.window()?.webContents.pasteAndMatchStyle());

  handle(Invoke.writeClipboardPng, bytes(64 * 1024 * 1024), (png) => {
    const image = nativeImage.createFromBuffer(Buffer.from(png));
    if (image.isEmpty()) throw new Error("The image could not be read.");
    clipboard.writeImage(image);
  });

  handle(Invoke.pickThemeFiles, nothing, async () => {
    const window = context.window();
    if (window === null) return null;
    const result = await dialog.showOpenDialog(window, {
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Themes", extensions: ["json", "jsonc", "css"] }],
    });
    if (result.canceled) return null;
    return Promise.all(
      result.filePaths.slice(0, MAX_THEME_FILES).map(async (file) => {
        const { size } = await fs.stat(file);
        if (size > MAX_THEME_FILE_BYTES) throw new Error("The theme file is too large.");
        return { name: path.basename(file), size, text: await fs.readFile(file, "utf8") };
      }),
    );
  });

  handle(Invoke.showContextMenu, object({ items: menuItems }), ({ items }) => showContextMenu(context, items));

  handle(
    Invoke.setNotificationBadge,
    object({ count: integer(0, 1_000_000), image: nullable(string(1_000_000)) }),
    ({ count }) => void app.setBadgeCount(count),
  );

  // The UI reconnects at once instead of waiting for a dead socket to time out.
  powerMonitor.on("resume", () => emit(Emit.systemResume));
  powerMonitor.on("unlock-screen", () => emit(Emit.systemResume));
};
