// The Mach-O check of the package, on made-up headers.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkMachOFolder, inspectMachO, isMachO } from "../../scripts/check-macho.mjs";

const X86_64 = 0x01000007;
const ARM64 = 0x0100000c;
const version = (major, minor = 0) => (major << 16) | (minor << 8);
const words = (...values) => {
  const data = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => data.writeUInt32LE(value >>> 0, i * 4));
  return data;
};

/** A 64-bit executable with one segment and one version command. */
function thin({ cpu = X86_64, minos = version(10, 15), command = "build", platform = 1 } = {}) {
  const segment = words(0x19, 72, ...Array(16).fill(0));
  segment.writeBigUInt64LE(200n, 48);
  const minimum =
    command === "build" ? words(0x32, 24, platform, minos, minos, 0) : command === "min" ? words(0x24, 16, minos, minos) : Buffer.alloc(0);
  const commands = Buffer.concat([segment, minimum]);
  const data = Buffer.alloc(200);
  Buffer.concat([words(0xfeedfacf, cpu, 0, 2, command ? 2 : 1, commands.length, 0, 0), commands]).copy(data);
  return data;
}

function universal(...slices) {
  const header = Buffer.alloc(4096);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt32BE(slices.length, 4);
  let offset = 4096;
  slices.forEach((slice, i) => {
    header.writeUInt32BE(slice.readUInt32LE(4), 8 + i * 20);
    header.writeUInt32BE(offset, 8 + i * 20 + 8);
    header.writeUInt32BE(slice.length, 8 + i * 20 + 12);
    offset += slice.length;
  });
  return Buffer.concat([header, ...slices]);
}

test("accepts Intel files for macOS 10.15 and older, also universal ones", () => {
  assert.deepEqual(inspectMachO(thin()), { archs: "x86_64", minimum: "10.15" });
  assert.equal(inspectMachO(thin({ minos: version(10, 11), command: "min" })).minimum, "10.11");
  assert.equal(inspectMachO(universal(thin(), thin({ cpu: ARM64, minos: version(11) }))).archs, "x86_64 arm64");
});

test("rejects files that would not run there", () => {
  const rejects = (data, reason) => assert.throws(() => inspectMachO(data), reason);
  rejects(thin({ cpu: ARM64 }), /not x86_64/);
  rejects(universal(thin({ cpu: ARM64 })), /not x86_64/);
  rejects(thin({ minos: version(11) }), /needs macOS 11\.0/);
  rejects(thin({ minos: version(10, 16), command: "min" }), /needs macOS 10\.16/);
  rejects(universal(thin({ minos: version(11) })), /needs macOS 11\.0/);
  rejects(thin({ command: null }), /which macOS/);
  rejects(thin({ platform: 2 }), /not macOS/);
});

test("rejects truncated files", () => {
  for (const length of [6, 20, 60, 110, 199]) assert.throws(() => inspectMachO(thin().subarray(0, length)), /truncated|broken/, `${length}`);
  const fat = universal(thin());
  assert.throws(() => inspectMachO(fat.subarray(0, 12)), /truncated/);
  assert.throws(() => inspectMachO(fat.subarray(0, fat.length - 1)), /truncated/);
});

test("finds every Mach-O file of a folder, whatever its name, and leaves Java classes alone", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "macho-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, "good.dylib"), thin());
  writeFileSync(join(folder, "addon.node"), thin({ cpu: ARM64 }));
  writeFileSync(join(folder, "helper"), thin({ minos: version(11) }));
  writeFileSync(join(folder, "cut"), thin().subarray(0, 50));
  writeFileSync(join(folder, "Demo.class"), Buffer.from("cafebabe00000034", "hex"));
  writeFileSync(join(folder, "text.txt"), "hello");
  assert.equal(isMachO(Buffer.from("cafebabe00000034", "hex")), false);
  const { found, errors } = checkMachOFolder(folder);
  assert.deepEqual(found.map((file) => file.name), ["good.dylib"]);
  assert.deepEqual(errors.map((error) => error.split(":")[0]).sort(), ["addon.node", "cut", "helper"]);
});
