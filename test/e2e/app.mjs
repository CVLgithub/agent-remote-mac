// Starts the packaged app (or a bare Electron with dist/app) and attaches over the DevTools protocol.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { freePort, GiveUp, sleep, until } from "./server.mjs";

/** Runs code in the app's main process, for things no page can cause: sleep, native dialogs, a crash. */
async function attachMain(port) {
  const target = await until("the main process", async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json())[0]);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => ((socket.onopen = resolve), (socket.onerror = reject)));
  const answers = new Map();
  let id = 0;
  let paused = () => undefined;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Debugger.paused") paused(message.params);
    answers.get(message.id)?.(message);
    answers.delete(message.id);
  };
  // Otherwise a question to an app that just ended would wait forever.
  const gone = { error: { message: "the app's main process is gone" } };
  socket.onclose = () => answers.forEach((answer) => answer(gone));
  const call = async (method, params) => {
    const { result, error } = await new Promise((resolve) => {
      if (socket.readyState !== WebSocket.OPEN) return resolve(gone);
      answers.set(++id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
    if (error) throw new Error(`${method}: ${error.message}`);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result?.value;
  };
  const source = (run, argument, require) => `(${run})(${require}("electron"), ${JSON.stringify(argument) ?? "undefined"})`;
  return {
    /** `run` gets Electron's module and one JSON argument, and cannot use anything else from the test. */
    evaluate: (run, argument) =>
      call("Runtime.evaluate", { expression: source(run, argument, `process.getBuiltinModule("module").createRequire(process.execPath)`), awaitPromise: true, returnByValue: true }),
    /** For a process started with --inspect-brk: stops at the app's first line, runs `run` there and lets go. */
    prepare: async (run) => {
      await call("Debugger.enable");
      await call("Debugger.setBreakpointByUrl", { urlRegex: "main\\.cjs$", lineNumber: 0 });
      const frame = new Promise((resolve) => {
        paused = ({ callFrames, hitBreakpoints }) => {
          if (hitBreakpoints?.length) resolve(callFrames[0].callFrameId);
          else void call("Debugger.resume");
        };
      });
      await call("Runtime.runIfWaitingForDebugger");
      await call("Debugger.evaluateOnCallFrame", { callFrameId: await frame, expression: source(run, undefined, "require") });
      await call("Debugger.disable");
    },
    close: () => socket.close(),
  };
}

/** A picture for a failed test. It ends up in public CI artifacts, so pairing links typed into fields stay out. */
export const failurePicture = (page, path) =>
  page.screenshot({ path, timeout: 5_000, style: "input, textarea { visibility: hidden !important }" }).catch(() => undefined);

/**
 * `inspect` allows `inMain`, and `beforeStart` runs in the main process before the app's own code, for example to
 * answer a native dialog. Both need a bare Electron with dist/app: the packaged app ignores --inspect on purpose.
 * `switches` are extra ones for Chromium, for example a fake microphone.
 */
export async function startApp({ command, root, userData, language = "en", env = {}, switches = [], beforeStart, inspect = Boolean(beforeStart) }) {
  const profile = userData ?? mkdtempSync(join(root, "app-"));
  const [port, mainPort] = [await freePort(), await freePort()];
  // Electron 32 crashes when it opens a window on the headless platform, so Linux needs a (virtual) X display.
  const linux = process.platform === "linux";
  if (linux && !process.env.DISPLAY) throw new Error("Set DISPLAY to an X server, for example a private Xvfb.");
  const flags = linux ? ["--ozone-platform=x11", "--no-sandbox", ...(process.env.AGENT_REMOTE_GPU_FLAGS?.split(" ") ?? ["--disable-gpu"]), "--password-store=basic"] : [];
  if (process.platform === "darwin") {
    flags.push("-AppleLanguages", `(${language})`);
    // Nobody brings the window to the front on a test machine, and macOS stops drawing covered windows.
    flags.push("--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-features=MacWebContentsOcclusion");
  }
  const [file, ...args] = command;
  const child = spawn(file, [...flags, ...(inspect ? [`--inspect${beforeStart ? "-brk" : ""}=127.0.0.1:${mainPort}`] : []), `--remote-debugging-port=${port}`, ...switches, ...args], {
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR ?? "/tmp", LANG: `${language}.UTF-8`, LANGUAGE: language,
      // Without the last entry Chromium waits for a session bus that test machines do not have.
      ...(linux ? { DISPLAY: process.env.DISPLAY, DBUS_SESSION_BUS_ADDRESS: "disabled:", ...(process.env.XAUTHORITY ? { XAUTHORITY: process.env.XAUTHORITY } : {}) } : {}),
      AGENT_REMOTE_USER_DATA: profile, ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (output = (output + data).slice(-20_000)));
  let exited = false;
  child.once("exit", () => (exited = true));

  let main;
  const stop = async ({ keepProfile = false } = {}) => {
    main?.close();
    child.kill("SIGTERM");
    for (let i = 0; i < 50 && !exited; i++) await sleep(100);
    if (!exited) child.kill("SIGKILL");
    if (!keepProfile && !userData) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    if (beforeStart) {
      main = await attachMain(mainPort);
      await main.prepare(beforeStart);
    }
    const browser = await until(
      "the app's DevTools port",
      () => {
        if (exited) throw new GiveUp(`The app exited: ${output.slice(-1500)}`);
        return chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      },
      30_000,
    ).catch((error) => {
      throw error instanceof GiveUp ? error : new Error(`${error.message}\nOutput of the app: ${output.slice(-1500)}`);
    });
    const page = await until("the app window", () =>
      browser.contexts()[0]?.pages().find((candidate) => candidate.url().startsWith("agent-remote://app")),
    );
    const problems = [];
    page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(`console: ${message.text()}`);
    });
    const inMain = async (run, argument) => (main ??= await attachMain(mainPort)).evaluate(run, argument);
    return { page, browser, port, profile, problems, output: () => output, exited: () => exited, inMain, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
