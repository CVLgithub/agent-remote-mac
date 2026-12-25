// The border between the UI and the main process: who may call, and what a call may contain.
import assert from "node:assert/strict";
import { test } from "node:test";
import { load } from "./load.mjs";

const { isTrustedSender, createHandle } = await load(
  "src/main/ipc.ts",
  "export const ipcMain = { handle: (channel, run) => (globalThis.ipcHandlers ??= new Map()).set(channel, run) };",
);
const v = await load("src/main/validate.ts");

const sender = {};
const window = { isDestroyed: () => false, webContents: sender };
const frame = (url, parent = null) => ({ url, parent });
const event = (senderFrame, from = sender) => ({ sender: from, senderFrame });

test("only the top frame of the app's own page is trusted", () => {
  assert.equal(isTrustedSender(event(frame("agent-remote://app/#/settings")), window), true);
  for (const url of ["agent-remote://app.example/", "agent-remote://other/", "https://example.com/agent-remote://app/", "about:blank", "blob:agent-remote://app/1", ""]) {
    assert.equal(isTrustedSender(event(frame(url)), window), false, url);
  }
  const top = frame("agent-remote://app/");
  assert.equal(isTrustedSender(event(frame("agent-remote://app/", top)), window), false, "a frame inside the page");
  assert.equal(isTrustedSender(event(top, {}), window), false, "another window");
  assert.equal(isTrustedSender(event(null), window), false, "a frame that is already gone");
  assert.equal(isTrustedSender(event(top), null), false, "no window");
  assert.equal(isTrustedSender(event(top), { ...window, isDestroyed: () => true }), false, "a closed window");
});

test("a request runs only with a trusted sender and a valid payload", async () => {
  const seen = [];
  createHandle(() => window)("demo", v.string(5), (value) => (seen.push(value), "done"));
  const call = globalThis.ipcHandlers.get("demo");
  const top = event(frame("agent-remote://app/"));
  assert.equal(await call(top, "hallo"), "done");
  await assert.rejects(call(top, "zu lang"), /at most 5 characters/);
  await assert.rejects(call(event(frame("https://example.com/")), "hallo"), /Untrusted IPC sender/);
  assert.deepEqual(seen, ["hallo"]);
});

test("payload checks accept the exact shape and nothing else", () => {
  assert.equal(v.nothing("ignored"), undefined);
  assert.equal(v.string(3)("abc"), "abc");
  assert.equal(v.nullable(v.string(3))(undefined), null);
  assert.equal(v.integer(1, 3)(3), 3);
  assert.equal(v.oneOf("light", "dark")("dark"), "dark");
  assert.deepEqual(v.object({ a: v.integer(0, 9) })({ a: 1, extra: 2 }), { a: 1 });
  assert.equal(v.bytes(2)(new Uint8Array(2)).byteLength, 2);
  for (const [parse, bad] of [
    [v.string(3), "abcd"], [v.string(3), 1], [v.string(3), null], [v.string(3), ["abc"]],
    [v.integer(1, 3), 0], [v.integer(1, 3), 4], [v.integer(1, 3), 1.5], [v.integer(1, 3), "2"], [v.integer(1, 3), NaN],
    [v.oneOf("light", "dark"), "system"], [v.oneOf("light"), undefined],
    [v.record, null], [v.record, []], [v.record, "x"],
    [v.object({ a: v.integer(0, 9) }), {}], [v.object({ a: v.integer(0, 9) }), null],
    [v.bytes(2), new Uint8Array(3)], [v.bytes(2), [1, 2]],
  ]) assert.throws(() => parse(bad), { name: "InvalidInputError" });
});

test("a rejected payload is never quoted in the error", () => {
  assert.throws(() => v.string(3)("geheim-123"), (error) => !error.message.includes("geheim"));
  assert.throws(() => v.oneOf("light")("geheim-123"), (error) => !error.message.includes("geheim"));
});
