import { ipcRenderer, webFrame, webUtils } from "electron";
import { APP_NAME, type PreloadFacts } from "../shared/app.ts";
import { Emit, Invoke, SYNC_FULLSCREEN, type EmitChannel, type InvokeChannel } from "../shared/channels.ts";

const invoke = (channel: InvokeChannel, payload?: unknown): Promise<any> => ipcRenderer.invoke(channel, payload);

const listen =
  <T = void>(channel: EmitChannel) =>
  (listener: (payload: T) => void): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: T) => listener(payload);
    ipcRenderer.on(channel, wrapped);
    return () => void ipcRenderer.removeListener(channel, wrapped);
  };

/** For parts of the bridge this client leaves out. The UI hides them; this answers anything left. */
const unavailable = (): Promise<never> => Promise.reject(new Error(`Not available in ${APP_NAME}.`));
const never = () => () => {};
const ignored = () => Promise.resolve();

/**
 * The object the web UI knows as `window.desktopBridge`. `test/contract` checks it against the
 * upstream `DesktopBridge` type of the pinned release, so a new upstream entry fails the build.
 */
export const createBridge = (facts: PreloadFacts) => ({
  // Identity
  getAppBranding: () => ({ baseName: APP_NAME, stageLabel: "Beta" as const, displayName: APP_NAME }),
  connectConfig: null,
  getRelayTelemetryEnabled: () => false,
  getClientPlatform: () => facts.platform,
  getSystemLocale: () => facts.locale,
  getPreferredSystemLanguages: () => facts.languages,

  // This app is a client only. There is no switch, no setting and no code path for a local server.
  getLocalEnvironmentEnabled: () => false,
  getLocalEnvironmentBootstraps: () => [],
  getLocalEnvironmentBearerToken: unavailable,

  // Storage
  getClientSettings: () => invoke(Invoke.getClientSettings),
  setClientSettings: (settings: unknown): Promise<void> => invoke(Invoke.setClientSettings, settings),
  getConnectionCatalog: (): Promise<string | null> => invoke(Invoke.getConnectionCatalog),
  setConnectionCatalog: (catalog: string): Promise<boolean> => invoke(Invoke.setConnectionCatalog, catalog),

  // Window and system
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  setNotificationBadge: (badge: { count: number; image: string | null }): Promise<void> =>
    invoke(Invoke.setNotificationBadge, badge),
  onNotificationBadgeClear: listen(Emit.notificationBadgeClear),
  onSystemResume: listen(Emit.systemResume),
  onTrackpadScrollBegin: listen(Emit.trackpadScrollBegin),
  onTrackpadScrollEnd: listen(Emit.trackpadScrollEnd),
  revealWindow: (): Promise<void> => invoke(Invoke.revealWindow),
  setTheme: (theme: "light" | "dark" | "system"): Promise<void> => invoke(Invoke.setTheme, theme),
  showContextMenu: <T extends string>(items: readonly unknown[]): Promise<T | null> =>
    invoke(Invoke.showContextMenu, { items }),
  openExternal: (url: string): Promise<boolean> => invoke(Invoke.openExternal, url),
  openSystemSettings: (pane: string): Promise<boolean> => invoke(Invoke.openSystemSettings, pane),
  checkSystemPermission: (pane: string): Promise<boolean> => invoke(Invoke.checkSystemPermission, pane),
  writeClipboardPng: (png: Uint8Array): Promise<void> => invoke(Invoke.writeClipboardPng, png),
  pickThemeFiles: () => invoke(Invoke.pickThemeFiles),
  pasteAsText: (): Promise<void> => invoke(Invoke.pasteAsText),
  onMenuAction: listen<string>(Emit.menuAction),
  getWindowFullscreenState: () => ipcRenderer.sendSync(SYNC_FULLSCREEN) === true,
  onWindowFullscreenStateChange: (listener: (fullscreen: boolean) => void, popout?: string) =>
    popout === undefined ? listen<boolean>(Emit.fullscreen)(listener) : () => {},
  getWindowZoomFactor: () => webFrame.getZoomFactor(),
  onQuitShortcut: never,

  // Left out: thread pop-outs, local files, editors, provider sign-in through a local callback
  allowThreadPopout: unavailable,
  revealThreadPopout: unavailable,
  pickFolder: () => Promise.resolve(null),
  toLocalBackendPath: () => Promise.resolve(null),
  pickProjectFavicon: () => Promise.resolve(null),
  startFileDrag: () => Promise.resolve(false),
  readMedia: () => Promise.resolve(null),
  probeRemoteEditors: () => Promise.resolve([]),
  receiveProviderAuthCallback: unavailable,
  cancelProviderAuthCallback: ignored,

  // Left out: SSH management
  discoverSshHosts: () => Promise.resolve([]),
  resolveSshHost: unavailable,
  ensureSshEnvironment: unavailable,
  releaseSshTunnelClaim: ignored,
  disconnectSshEnvironment: ignored,
  fetchSshEnvironmentDescriptor: unavailable,
  bootstrapSshBearerSession: unavailable,
  fetchSshSessionState: unavailable,
  onSshPasswordPrompt: never,
  onSshPasswordPromptSettled: never,
  resolveSshPasswordPrompt: ignored,

  // Left out: snapshots
  requestSnapShotPermissions: unavailable,
  getSnapShotState: unavailable,
  setupSnapShot: unavailable,
  previewSnapShotConfig: unavailable,
  applySnapShotConfig: unavailable,
  checkSnapShotShortcut: unavailable,
  setSnapShotShortcutSuppressed: ignored,
  listPendingSnapShots: () => Promise.resolve([]),
  readSnapShot: unavailable,
  setSnapShotAnimationDestination: ignored,
  dismissSnapShotAnimation: ignored,
  acknowledgeSnapShot: ignored,
  onSnapShotEvent: never,

  // Left out: everything that manages a server on this Mac
  getServerExposureState: unavailable,
  setServerExposureMode: unavailable,
  setTailscaleServeEnabled: unavailable,
  getAdvertisedEndpoints: () => Promise.resolve([]),
  getWslState: () =>
    Promise.resolve({
      enabled: false,
      distro: null,
      available: false,
      wslOnly: false,
      distros: [],
      preflightError: null,
    }),
  setWslBackendEnabled: unavailable,
  setWslDistro: unavailable,
  setWslOnly: unavailable,
  cliCommand: {
    getState: () => Promise.resolve({ supported: false, installedPath: null, onPath: false, launcherPath: null }),
    install: unavailable,
    uninstall: unavailable,
    addToPath: unavailable,
  },

  // No self-update: the official feed would offer an app that cannot start on Catalina.
  getUpdateState: () => Promise.resolve(updatesOff(facts)),
  setUpdateChannel: () => Promise.resolve(updatesOff(facts)),
  checkForUpdate: () => Promise.resolve({ checked: false, state: updatesOff(facts) }),
  downloadUpdate: () => Promise.resolve({ accepted: false, completed: false, state: updatesOff(facts) }),
  installUpdate: () => Promise.resolve({ accepted: false, completed: false, state: updatesOff(facts) }),
  onUpdateState: never,

  webLinks: { setReady: ignored, onOpen: never },
  appActivation: { setReady: ignored, complete: ignored, onRequest: never },

  // Only port forwarding. The built-in browser is off, so the UI never asks for the rest.
  preview: {
    forwardPort: (environmentId: string, remotePort: number) =>
      invoke(Invoke.forwardPort, { environmentId, remotePort }),
    stopPortForward: (environmentId: string, remotePort: number): Promise<void> =>
      invoke(Invoke.stopPortForward, { environmentId, remotePort }),
    listPortForwards: () => invoke(Invoke.listPortForwards),
    sharesLoopback: (environmentId: string): Promise<boolean> => invoke(Invoke.sharesLoopback, { environmentId }),
    onPortForwards: listen<any>(Emit.portForwards),
    onTunnelAccessRequest: listen<any>(Emit.tunnelAccessRequest),
    resolveTunnelAccess: (requestId: string, url: string | null): Promise<void> =>
      invoke(Invoke.resolveTunnelAccess, { requestId, url }),
    setAnnotationTheme: ignored,
    setForwardedShortcuts: ignored,
    onPointerEvent: never,
    onOpenLink: never,
    onStateChange: never,
    onFindResult: never,
  },
});

const updatesOff = (facts: PreloadFacts) => ({
  enabled: false,
  status: "disabled" as const,
  channel: "latest" as const,
  currentVersion: facts.appVersion,
  hostArch: "x64" as const,
  appArch: "x64" as const,
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
});

export type AgentRemoteBridge = ReturnType<typeof createBridge>;
