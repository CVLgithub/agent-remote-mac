// Starts the packaged app (or a bare Electron with dist/app) and attaches over the DevTools protocol.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { freePort, GiveUp, sleep, until } from "./server.mjs";

export async function startApp({ command, root, userData, language = "en", env = {} }) {
  const profile = userData ?? mkdtempSync(join(root, "app-"));
  const port = await freePort();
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
  const child = spawn(file, [...flags, `--remote-debugging-port=${port}`, ...args], {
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

  const stop = async ({ keepProfile = false } = {}) => {
    child.kill("SIGTERM");
    for (let i = 0; i < 50 && !exited; i++) await sleep(100);
    if (!exited) child.kill("SIGKILL");
    if (!keepProfile && !userData) rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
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
    return { page, browser, port, profile, problems, output: () => output, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
