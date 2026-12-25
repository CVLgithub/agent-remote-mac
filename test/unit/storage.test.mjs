// Saved computers and settings: nothing is lost, nothing is readable, and a damaged file never stops the app.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { folder, load } from "./load.mjs";

const { readText, writeTextAtomic, setAside, serialize } = await load("src/main/storage.ts");
const { createCatalog, summarize } = await load("src/main/catalog.ts");
const { settings } = await load("src/main/features/settings.ts");

const catalogText = (ids, extra = {}) =>
  JSON.stringify({
    schemaVersion: 1,
    targets: ids.map((environmentId) => ({ environmentId })),
    profiles: ids.map((id) => ({ httpBaseUrl: `http://${id}.example:4000/` })),
    credentials: ids.map(() => ({ token: "geheim-123" })),
    ...extra,
  });

/** A catalog with a toy cipher, plus a record of what the user would have been told. */
function stand(t, { key = 1, available = true, startOver = true } = {}) {
  const dir = folder(t);
  const file = join(dir, "connections.json");
  const state = { key, available, startOver };
  const told = [];
  const flip = (data) => Buffer.from(data.map((byte) => byte ^ state.key));
  const make = () =>
    createCatalog(
      file,
      { isAvailable: () => state.available, encrypt: (text) => flip(Buffer.from(text)), decrypt: (data) => flip(data).toString() },
      {
        locked: async () => void told.push("locked"),
        unreadable: async () => (told.push("unreadable"), state.startOver),
        kept: (name) => told.push(`kept ${name}`),
      },
    );
  return { dir, file, state, told, make, files: () => readdirSync(dir).sort() };
}

test("a file is replaced as a whole and only its owner may read it", async (t) => {
  const file = join(folder(t), "new/a.json");
  assert.equal(await readText(file), null);
  await writeTextAtomic(file, "eins");
  await Promise.all([writeTextAtomic(file, "zwei"), writeTextAtomic(file, "drei")]);
  assert.match(await readText(file), /^(zwei|drei)$/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(file, "..")), ["a.json"], "no temporary files stay behind");
});

test("a file set aside never replaces an earlier one", async (t) => {
  const dir = folder(t);
  const now = new Date("2026-01-02T03:04:05Z");
  for (const content of ["eins", "zwei"]) {
    writeFileSync(join(dir, "a.json"), content);
    await setAside(join(dir, "a.json"), now);
  }
  assert.equal(readFileSync(join(dir, "a.unreadable-2026-01-02T03-04-05.json"), "utf8"), "eins");
  assert.equal(readFileSync(join(dir, "a.unreadable-2026-01-02T03-04-05-1.json"), "utf8"), "zwei");
  await assert.rejects(setAside(join(dir, "missing.json")));
});

test("tasks run in order, also after a failure", async () => {
  const inOrder = serialize();
  const seen = [];
  const slow = inOrder(() => new Promise((resolve) => setTimeout(() => resolve(seen.push("eins")), 20)));
  const broken = inOrder(async () => { throw new Error("no"); });
  const last = inOrder(async () => seen.push("zwei"));
  await assert.rejects(broken);
  await Promise.all([slow, last]);
  assert.deepEqual(seen, ["eins", "zwei"]);
});

test("the catalog comes back after a restart and is never stored in plain text", async (t) => {
  const s = stand(t);
  assert.equal(await s.make().read(), null);
  const first = s.make();
  assert.equal(await first.write(catalogText(["nord"])), true);
  assert.deepEqual([...first.origins()], ["http://nord.example:4000"]);
  assert.doesNotMatch(readFileSync(s.file, "utf8"), /geheim|nord/);
  const second = s.make();
  assert.equal(await second.read(), catalogText(["nord"]));
  assert.deepEqual([...second.origins()], ["http://nord.example:4000"]);
  assert.deepEqual(s.told, []);
});

test("without the keychain the file stays untouched and the user is told every time", async (t) => {
  const s = stand(t);
  await s.make().write(catalogText(["nord"]));
  const before = readFileSync(s.file, "utf8");
  s.state.available = false;
  const catalog = s.make();
  assert.equal(await catalog.read(), null);
  assert.equal(await catalog.write(catalogText(["neu"])), false);
  // The key turning up later in the same run must not let the empty view of the UI replace the file.
  s.state.available = true;
  assert.equal(await catalog.write(catalogText(["neu"])), false);
  assert.equal(readFileSync(s.file, "utf8"), before);
  assert.deepEqual(s.told, ["locked", "locked", "locked"]);
  assert.equal(await s.make().read(), catalogText(["nord"]), "the next start finds everything again");
});

test("a first start without the keychain asks for nothing until something has to be saved", async (t) => {
  const s = stand(t, { available: false });
  const catalog = s.make();
  assert.equal(await catalog.read(), null);
  assert.deepEqual(s.told, []);
  assert.equal(await catalog.write(catalogText(["neu"])), false);
  assert.deepEqual(s.told, ["locked"]);
  assert.deepEqual(s.files(), []);
});

test("a file nobody can read is kept, and pairing starts over", async (t) => {
  const good = JSON.stringify({ version: 1, encrypted: Buffer.from("[1]").toString("base64") });
  for (const damaged of ["", "{", "null", "[]", '{"version":1}', '{"version":2,"encrypted":"AAAA"}', good]) {
    const s = stand(t);
    writeFileSync(s.file, damaged);
    const catalog = s.make();
    assert.equal(await catalog.read(), null);
    assert.deepEqual(s.told, ["unreadable"], damaged);
    assert.equal(await catalog.write(catalogText(["neu"])), true);
    const [kept] = s.files().filter((name) => name.includes("unreadable"));
    assert.equal(readFileSync(join(s.dir, kept), "utf8"), damaged);
    assert.equal(await s.make().read(), catalogText(["neu"]));
  }
});

test("a file encrypted with another key is kept too", async (t) => {
  const s = stand(t);
  await s.make().write(catalogText(["nord"]));
  const before = readFileSync(s.file, "utf8");
  s.state.key = 2;
  assert.equal(await s.make().read(), null);
  assert.equal(readFileSync(join(s.dir, s.files()[0]), "utf8"), before);
});

test("the user can quit instead, and nothing changes", async (t) => {
  const s = stand(t, { startOver: false });
  writeFileSync(s.file, "{");
  const catalog = s.make();
  assert.equal(await catalog.read(), null);
  assert.equal(await catalog.write(catalogText(["neu"])), false);
  assert.deepEqual(s.files(), ["connections.json"]);
  assert.equal(readFileSync(s.file, "utf8"), "{");
});

test("a list that empties itself is kept, a computer removed by hand is not", async (t) => {
  const s = stand(t);
  await s.make().write(catalogText(["nord", "sued"]));
  const catalog = s.make();
  await catalog.read();
  assert.equal(await catalog.write(catalogText(["nord"], { removedEnvironmentIds: ["sued"] })), true);
  assert.equal(await catalog.write(catalogText([], { removedEnvironmentIds: ["nord", "sued"] })), true);
  assert.deepEqual(s.told, []);
  await catalog.write(catalogText(["nord"]));
  assert.equal(await catalog.write(catalogText([])), true);
  assert.equal(s.told.length, 1);
  assert.match(s.told[0], /^kept connections\.unreadable-/);
  assert.equal(s.files().length, 2);
});

test("the summary holds no credentials and survives odd entries", () => {
  assert.equal(summarize("{"), null);
  assert.equal(summarize("[]"), null);
  const odd = summarize(JSON.stringify({ targets: [null, 1, {}, { environmentId: "a" }], profiles: [{ httpBaseUrl: "x" }, {}], removedEnvironmentIds: "b" }));
  assert.deepEqual([[...odd.environments], [...odd.removed], [...odd.origins]], [["a"], [], []]);
  const summary = summarize(catalogText(["nord"]));
  assert.ok(!Object.values(summary).some((values) => [...values].join().includes("geheim")));
});

test("damaged settings are kept and the app starts with its defaults", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  const dir = folder(t);
  const calls = new Map();
  const context = { userDataPath: dir, handle: (channel, parse, run) => calls.set(channel, (value) => run(parse(value))) };
  settings(context);
  const [get, set] = calls.values();
  assert.deepEqual(await get(), { language: "system", notificationMode: "notifications" });
  await set({ language: "de" });
  assert.deepEqual(await get(), { language: "de" });
  for (const damaged of ["", "{\"language\":", "[]", "null"]) {
    writeFileSync(join(dir, "settings.json"), damaged);
    assert.deepEqual(await get(), { language: "system", notificationMode: "notifications" });
  }
  assert.equal(readdirSync(dir).filter((name) => name.includes("unreadable")).length, 4);
  mkdirSync(join(dir, "settings.json"));
  assert.deepEqual(await get(), { language: "system", notificationMode: "notifications" }, "even a folder in its place");
  await set({ language: "de" });
  assert.deepEqual(await get(), { language: "de" });
});
