// Two ways to one computer (as with LAN and Tailscale), a path that dies, sleep, and a server that goes and comes back.
// Everything stays on loopback: a forwarder stands in for each network path.
import assert from "node:assert/strict";
import { join } from "node:path";
import { startForwarder } from "./forwarder.mjs";
import { pair, pairingLink, scenario } from "./scenario.mjs";
import { until } from "./server.mjs";

// macOS only sets up 127.0.0.1; there the two paths differ by port alone.
const SECOND_HOST = process.platform === "darwin" ? "127.0.0.1" : "127.0.0.2";

await scenario(async ({ step, openServer, openApp, defer, bare, out, log }) => {
  const [server, app] = await Promise.all([openServer("Rechner Nord"), openApp({ inspect: bare })]);
  const { page } = app;
  const lan = await startForwarder({ target: server });
  const tailnet = await startForwarder({ target: server, host: SECOND_HOST });
  defer(lan.stop);
  defer(tailnet.stop);

  const list = page.getByRole("list", { name: /^Routes to Rechner Nord/ });
  const route = (path) => list.getByRole("listitem").filter({ hasText: `${path.host}:${path.port}` });
  const uses = (path) => () => route(path).getByText("In use").isVisible();
  const usesNone = async () => !(await list.getByText("In use").isVisible());
  const attempts = () => lan.attempts() + tailnet.attempts();
  /** Waits until the app has slowed down its retries, so an attempt right after an event was caused by it. */
  const quiet = async (ms) => {
    let last = attempts();
    let since = Date.now();
    await until(`${ms} ms without an attempt`, () => {
      if (attempts() !== last) [last, since] = [attempts(), Date.now()];
      return Date.now() - since > ms;
    }, 45_000);
  };
  const triesWithin = async (what, ms) => {
    const before = attempts();
    const started = Date.now();
    await until(`an attempt after ${what}`, () => attempts() > before, ms);
    log(`    first attempt ${Date.now() - started} ms after ${what}`);
  };

  /** The computer's new name only reaches the app over a working connection. */
  const receives = async (name, timeout = 8_000) => {
    await server.cli("environment", "name", name);
    await list.and(page.getByRole("list", { name: `Routes to ${name}, preferred first` })).waitFor({ timeout });
  };

  await step("pairs over the first path", async () => {
    await page.getByText("No computer connected").waitFor();
    await pair(page, server, lan.origin);
    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.getByRole("button", { name: "Routes", exact: true }).click();
    await until("the first path in use", uses(lan));
  });

  await step("adds a second path to the same computer", async () => {
    await page.getByRole("button", { name: "Add route" }).click();
    const dialog = page.getByRole("dialog").last();
    await dialog.locator("input").first().fill(await pairingLink(server, tailnet.origin));
    await page.screenshot({ path: join(out, "connections-1-add-route.png"), style: "input { visibility: hidden !important }" });
    await dialog.getByRole("button", { name: /^Add/ }).last().click();
    await route(tailnet).waitFor();
    assert.equal(await list.getByRole("listitem").count(), 2);
    await page.screenshot({ path: join(out, "connections-2-two-routes.png") });
  });

  await step("switches to the other path when the one in use dies", async () => {
    const [active, other] = (await uses(lan)()) ? [lan, tailnet] : [tailnet, lan];
    await active.cut();
    const started = Date.now();
    await until("the other path in use", uses(other), 15_000);
    log(`    switched after ${Date.now() - started} ms`);
    await receives("Rechner Nord im Keller");
    await page.screenshot({ path: join(out, "connections-3-switched.png") });
    await active.restore();
  });

  const event = async (name) => {
    if (name === "wake") await app.inMain(({ powerMonitor }) => void powerMonitor.emit("resume"));
    else await page.context().setOffline(name === "offline");
  };

  if (bare) {
    await step("returns to the preferred path after waking up", async () => {
      assert.equal(await uses(tailnet)(), false);
      await event("wake");
      await until("the preferred path in use", uses(tailnet), 10_000);
    });

    await step("notices on waking up that the connection died in its sleep", async () => {
      for (const path of [lan, tailnet]) path.freeze();
      const started = Date.now();
      await event("wake");
      await receives("Rechner Nord im Büro", 5_000);
      log(`    up to date ${Date.now() - started} ms after waking up`);
    });
  } else log("--  skipped: waking up (needs a bare Electron)");

  await step("shows that the computer is gone", async () => {
    for (const path of [lan, tailnet]) path.refuse();
    await until("no path in use", usesNone);
    await quiet(3_000);
    await page.screenshot({ path: join(out, "connections-4-gone.png") });
  });

  if (bare) {
    await step("tries again at once after waking up", async () => {
      await event("wake");
      await triesWithin("waking up", 500);
    });
  }

  await step("reconnects at once when the network is back", async () => {
    await event("offline");
    await quiet(3_000);
    for (const path of [lan, tailnet]) await path.restore();
    await event("online");
    await triesWithin("the network came back", 500);
    await until("a path in use", async () => !(await usesNone()), 5_000);
    await receives("Rechner Nord");
  });
});
