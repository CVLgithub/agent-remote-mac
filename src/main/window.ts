import { app, BrowserWindow, dialog, ipcMain, nativeTheme, screen } from "electron";
import * as path from "node:path";
import { APP_NAME, APP_ORIGIN, PRELOAD_FACTS_ARGUMENT, type PreloadFacts } from "../shared/app.ts";
import { Emit, SYNC_FULLSCREEN, type EmitChannel } from "../shared/channels.ts";
import { MIN_HEIGHT, MIN_WIDTH, restoreBounds } from "./bounds.ts";
import { installContextMenu } from "./context-menu.ts";
import { isTrustedSender } from "./ipc.ts";
import { openExternal } from "./open-external.ts";
import { rateLimit } from "./rate-limit.ts";
import { readText, writeTextAtomic } from "./storage.ts";

const facts = (): PreloadFacts => ({
  platform: process.platform,
  locale: app.getSystemLocale() || null,
  languages: app.getPreferredSystemLanguages(),
  appVersion: app.getVersion(),
});

const openLink = (url: string) => void openExternal(url).catch(() => undefined);

/** Off in the shipped app. For a look at a problem, start it from the terminal with AGENT_REMOTE_DEVTOOLS=1. */
export const devToolsAllowed = () => !app.isPackaged || process.env.AGENT_REMOTE_DEVTOOLS === "1";

const isAppUrl = (url: string) => url === APP_ORIGIN || url.startsWith(`${APP_ORIGIN}/`);

/** Keeps the three window buttons in the middle of the UI's top bar, which grows with the zoom while they do not. */
function placeWindowButtons(window: BrowserWindow): void {
  if (process.platform !== "darwin" || window.isDestroyed() || window.isFullScreen()) return;
  const [topBar, button] = [52, 14];
  window.setWindowButtonPosition({ x: 16, y: Math.round((topBar * window.webContents.getZoomFactor() - button) / 2) });
}

/** Zooms the UI by a step, or back to normal with null. */
export function zoom(window: BrowserWindow | null, step: number | null): void {
  if (window === null) return;
  const { webContents } = window;
  webContents.setZoomLevel(step === null ? 0 : Math.max(-3, Math.min(webContents.getZoomLevel() + step, 5)));
  placeWindowButtons(window);
}

export async function createMainWindow(userDataPath: string, page = ""): Promise<BrowserWindow> {
  const boundsFile = path.join(userDataPath, "window.json");
  const savedBounds = await readText(boundsFile).catch(() => null);
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    ...restoreBounds(savedBounds, (bounds) => screen.getDisplayMatching(bounds).workArea),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    title: APP_NAME,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 19 } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      additionalArguments: [PRELOAD_FACTS_ARGUMENT + encodeURIComponent(JSON.stringify(facts()))],
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      // The console of a window that holds access tokens is no place for pasted code.
      devTools: devToolsAllowed(),
      spellcheck: true,
      backgroundThrottling: true,
    },
  });
  const contents = window.webContents;
  const emit = (channel: EmitChannel, payload?: unknown) => {
    if (!window.isDestroyed()) contents.send(channel, payload);
  };

  contents.setWindowOpenHandler(({ url }) => {
    openLink(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event) => {
    if (isAppUrl(event.url)) return;
    event.preventDefault();
    openLink(event.url);
  });
  contents.on("will-redirect", (event) => {
    if (event.isMainFrame && !isAppUrl(event.url)) event.preventDefault();
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());

  // A crashed page otherwise stays white until the app is restarted by hand. One that keeps crashing
  // must not reload forever, so after three times the user decides.
  const mayReload = rateLimit(3, 60_000);
  contents.on("render-process-gone", (_event, { reason }) => {
    if (reason === "clean-exit" || window.isDestroyed()) return;
    if (mayReload()) return contents.reload();
    window.show();
    void dialog
      .showMessageBox(window, {
        type: "error",
        message: "Die Oberfläche ist mehrmals abgestürzt",
        detail: "Deine Rechner und laufende Agenten sind davon nicht betroffen.",
        buttons: ["Neu laden", "Beenden"],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response !== 0) app.quit();
        else if (!window.isDestroyed()) contents.reload();
      });
  });

  installContextMenu(window);
  // A held ⌘W closes one panel, not each one behind it.
  contents.on("before-input-event", (event, input) => {
    const held = input.type === "keyDown" && input.isAutoRepeat && !input.alt && !input.shift;
    if (held && (process.platform === "darwin" ? input.meta : input.control) && input.key.toLowerCase() === "w") event.preventDefault();
  });
  contents.on("input-event", (_event, input) => {
    if (input.type === "gestureScrollBegin") emit(Emit.trackpadScrollBegin);
    else if (input.type === "gestureScrollEnd") emit(Emit.trackpadScrollEnd);
  });
  window.on("enter-full-screen", () => emit(Emit.fullscreen, true));
  window.on("leave-full-screen", () => {
    emit(Emit.fullscreen, false);
    placeWindowButtons(window);
  });
  // Chromium remembers the zoom from the last run.
  contents.on("did-finish-load", () => placeWindowButtons(window));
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
  // A reload during the first load rejects this promise; the reload itself is fine.
  window.loadURL(`${APP_ORIGIN}/${page && `#${page}`}`).catch(() => undefined);
  return window;
}
