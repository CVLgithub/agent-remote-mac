import { app, BrowserWindow, ipcMain, nativeTheme, screen, shell } from "electron";
import * as path from "node:path";
import { APP_NAME, APP_ORIGIN, PRELOAD_FACTS_ARGUMENT, type PreloadFacts } from "../shared/app.ts";
import { Emit, SYNC_FULLSCREEN, type EmitChannel } from "../shared/channels.ts";
import { isTrustedSender } from "./ipc.ts";
import { externalUrl } from "./links.ts";
import { readText, writeTextAtomic } from "./storage.ts";

interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const facts = (): PreloadFacts => ({
  platform: process.platform,
  locale: app.getSystemLocale() || null,
  languages: app.getPreferredSystemLanguages(),
  appVersion: app.getVersion(),
});

/** The window goes back to where it was, unless that screen is gone. */
async function savedBounds(file: string): Promise<Bounds | null> {
  try {
    const { x, y, width, height } = JSON.parse((await readText(file)) ?? "null") as Bounds;
    if (![x, y, width, height].every(Number.isInteger) || width < 400 || height < 300) return null;
    const area = screen.getDisplayMatching({ x, y, width, height }).workArea;
    const visible = x < area.x + area.width && x + width > area.x && y >= area.y && y < area.y + area.height;
    return visible ? { x, y, width, height } : null;
  } catch {
    return null;
  }
}

const openExternally = (value: string) => {
  const url = externalUrl(value);
  if (url !== null) void shell.openExternal(url).catch(() => undefined);
};

const isAppUrl = (url: string) => url === APP_ORIGIN || url.startsWith(`${APP_ORIGIN}/`);

export async function createMainWindow(userDataPath: string): Promise<BrowserWindow> {
  const boundsFile = path.join(userDataPath, "window.json");
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    ...(await savedBounds(boundsFile)),
    minWidth: 480,
    minHeight: 400,
    show: false,
    title: APP_NAME,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 18 } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      additionalArguments: [PRELOAD_FACTS_ARGUMENT + encodeURIComponent(JSON.stringify(facts()))],
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: true,
    },
  });
  const contents = window.webContents;
  const emit = (channel: EmitChannel, payload?: unknown) => {
    if (!window.isDestroyed()) contents.send(channel, payload);
  };

  contents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event) => {
    if (isAppUrl(event.url)) return;
    event.preventDefault();
    openExternally(event.url);
  });
  contents.on("will-redirect", (event) => {
    if (event.isMainFrame && !isAppUrl(event.url)) event.preventDefault();
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());

  // A crashed page otherwise stays white until the app is restarted by hand.
  contents.on("render-process-gone", (_event, { reason }) => {
    if (reason !== "clean-exit" && !window.isDestroyed()) contents.reload();
  });

  contents.on("input-event", (_event, input) => {
    if (input.type === "gestureScrollBegin") emit(Emit.trackpadScrollBegin);
    else if (input.type === "gestureScrollEnd") emit(Emit.trackpadScrollEnd);
  });
  window.on("enter-full-screen", () => emit(Emit.fullscreen, true));
  window.on("leave-full-screen", () => emit(Emit.fullscreen, false));
  const onFullscreen = (event: Electron.IpcMainEvent) => {
    event.returnValue = isTrustedSender(event, window) && window.isFullScreen();
  };
  ipcMain.on(SYNC_FULLSCREEN, onFullscreen);

  let saveTimer: NodeJS.Timeout | undefined;
  const saveBounds = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (window.isDestroyed() || window.isFullScreen() || window.isMinimized()) return;
      void writeTextAtomic(boundsFile, JSON.stringify(window.getNormalBounds())).catch(() => undefined);
    }, 500);
  };
  window.on("resize", saveBounds);
  window.on("move", saveBounds);
  window.on("closed", () => {
    clearTimeout(saveTimer);
    ipcMain.removeListener(SYNC_FULLSCREEN, onFullscreen);
  });

  window.once("ready-to-show", () => window.show());
  void window.loadURL(`${APP_ORIGIN}/`);
  return window;
}
