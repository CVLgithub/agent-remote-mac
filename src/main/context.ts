import type { BrowserWindow } from "electron";
import type { EmitChannel, InvokeChannel } from "../shared/channels.ts";
import type { Parser } from "./validate.ts";

/** What a feature module gets from the shell. Features never touch `ipcMain` or the window directly. */
export interface AppContext {
  /** The main window, or null while none exists. */
  readonly window: () => BrowserWindow | null;
  /** Brings the main window to the front. A closed one opens anew, at `page` of the UI if given, such as "/settings/general". */
  readonly showWindow: (page?: string) => Promise<void>;
  /** Registers one request. Only the app's own main frame may call it, and `parse` checks the payload. */
  readonly handle: <Input, Output>(
    channel: InvokeChannel,
    parse: Parser<Input>,
    handler: (input: Input) => Output | Promise<Output>,
  ) => void;
  /** Sends an event to the UI; dropped while no window exists. */
  readonly emit: (channel: EmitChannel, payload?: unknown) => void;
  /** Runs before the app quits. */
  readonly onQuit: (dispose: () => void) => void;
  readonly userDataPath: string;
}

export type Feature = (context: AppContext) => void;
