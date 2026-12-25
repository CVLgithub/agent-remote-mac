/** Renderer → main requests (`ipcRenderer.invoke`). */
export const Invoke = {
  getClientSettings: "client-settings:get",
  setClientSettings: "client-settings:set",
  getConnectionCatalog: "connection-catalog:get",
  setConnectionCatalog: "connection-catalog:set",
  openExternal: "shell:open-external",
  openSystemSettings: "shell:open-system-settings",
  checkSystemPermission: "shell:check-system-permission",
  setTheme: "window:set-theme",
  revealWindow: "window:reveal",
  pasteAsText: "window:paste-as-text",
  writeClipboardPng: "clipboard:write-png",
  pickThemeFiles: "dialog:pick-theme-files",
  showContextMenu: "menu:context",
  setNotificationBadge: "notifications:set-badge",
  forwardPort: "ports:forward",
  stopPortForward: "ports:stop",
  listPortForwards: "ports:list",
  sharesLoopback: "ports:shares-loopback",
  resolveTunnelAccess: "ports:resolve-tunnel-access",
} as const;
export type InvokeChannel = (typeof Invoke)[keyof typeof Invoke];

/** Main → renderer events (`webContents.send`). */
export const Emit = {
  systemResume: "system:resume",
  trackpadScrollBegin: "window:trackpad-scroll-begin",
  trackpadScrollEnd: "window:trackpad-scroll-end",
  fullscreen: "window:fullscreen",
  menuAction: "menu:action",
  notificationBadgeClear: "notifications:badge-clear",
  portForwards: "ports:changed",
  tunnelAccessRequest: "ports:tunnel-access-request",
} as const;
export type EmitChannel = (typeof Emit)[keyof typeof Emit];

/** The only synchronous request: the UI reads the state before its first paint. */
export const SYNC_FULLSCREEN = "window:fullscreen-sync";
