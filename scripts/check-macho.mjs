// Reads every Mach-O file of a folder: it needs an x86_64 slice that runs on macOS 10.15. Plain Node, no Mac needed.
//   node scripts/check-macho.mjs "out/Agent Remote.app"
import { closeSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const X86_64 = 0x01000007;
const CPU_NAMES = { [X86_64]: "x86_64", 0x0100000c: "arm64", 7: "i386", 12: "arm" };
const THIN = { 0xfeedface: [false, false], 0xfeedfacf: [false, true], 0xcefaedfe: [true, false], 0xcffaedfe: [true, true] };
const FAT = { 0xcafebabe: false, 0xcafebabf: true };
const LC_SEGMENT = 0x1;
const LC_SEGMENT_64 = 0x19;
const LC_VERSION_MIN_MACOSX = 0x24;
const LC_BUILD_VERSION = 0x32;
export const MAXIMUM = [10, 15];

/** True when the first bytes are a Mach-O or universal header. Java class files share the universal magic. */
export function isMachO(head) {
  if (head.length < 4) return false;
  const magic = head.readUInt32BE(0);
  if (magic in THIN) return true;
  return magic in FAT && (head.length < 8 || head.readUInt32BE(4) < 30);
}

const dotted = (value) => {
  const patch = value & 0xff;
  return `${value >>> 16}.${(value >>> 8) & 0xff}${patch ? `.${patch}` : ""}`;
};

function readThin(data) {
  const format = THIN[data.length >= 4 ? data.readUInt32BE(0) : 0];
  if (!format) throw new Error("a slice has no Mach-O header");
  const [little, wide] = format;
  const header = wide ? 32 : 28;
  if (data.length < header) throw new Error("truncated header");
  const u32 = (at) => (little ? data.readUInt32LE(at) : data.readUInt32BE(at));
  const u64 = (at) => Number(little ? data.readBigUInt64LE(at) : data.readBigUInt64BE(at));
  const cpu = u32(4);
  const commands = u32(16);
  const end = header + u32(20);
  if (end > data.length) throw new Error("truncated load commands");
  let at = header;
  let minimum = null;
  for (let i = 0; i < commands; i++) {
    if (at + 8 > end) throw new Error("truncated load commands");
    const command = u32(at);
    const size = u32(at + 4);
    if (size < 8 || at + size > end) throw new Error("broken load command");
    if (command === LC_SEGMENT_64 || command === LC_SEGMENT) {
      const long = command === LC_SEGMENT_64;
      const offset = long ? u64(at + 40) : u32(at + 32);
      const length = long ? u64(at + 48) : u32(at + 36);
      if (offset + length > data.length) throw new Error("truncated: a segment ends behind the file");
    } else if (command === LC_BUILD_VERSION) {
      if (u32(at + 8) !== 1) throw new Error(`built for platform ${u32(at + 8)}, not macOS`);
      minimum = Math.max(minimum ?? 0, u32(at + 12));
    } else if (command === LC_VERSION_MIN_MACOSX) {
      minimum = Math.max(minimum ?? 0, u32(at + 8));
    }
    at += size;
  }
  return { cpu, arch: CPU_NAMES[cpu] ?? `cpu ${cpu}`, minimum };
}

function slices(data) {
  const wide = FAT[data.readUInt32BE(0)];
  if (wide === undefined) return [readThin(data)];
  if (data.length < 8) throw new Error("truncated universal header");
  const count = data.readUInt32BE(4);
  const size = wide ? 32 : 20;
  if (count === 0 || 8 + count * size > data.length) throw new Error("truncated universal header");
  return Array.from({ length: count }, (_, i) => {
    const at = 8 + i * size;
    const offset = wide ? Number(data.readBigUInt64BE(at + 8)) : data.readUInt32BE(at + 8);
    const length = wide ? Number(data.readBigUInt64BE(at + 16)) : data.readUInt32BE(at + 12);
    if (offset + length > data.length) throw new Error("truncated: a slice ends behind the file");
    return readThin(data.subarray(offset, offset + length));
  });
}

/** Returns a description for a good file and throws with the reason for a bad one. */
export function inspectMachO(data) {
  const all = slices(data);
  const archs = all.map((slice) => slice.arch).join(" ");
  const intel = all.find((slice) => slice.cpu === X86_64);
  if (!intel) throw new Error(`built for ${archs}, not x86_64`);
  if (intel.minimum === null) throw new Error("does not say which macOS it needs");
  const [major, minor] = [intel.minimum >>> 16, (intel.minimum >>> 8) & 0xff];
  if (major > MAXIMUM[0] || (major === MAXIMUM[0] && minor > MAXIMUM[1])) throw new Error(`needs macOS ${dotted(intel.minimum)}`);
  return { archs, minimum: dotted(intel.minimum) };
}

/** Everything below a folder. Symlinks are listed but not followed: frameworks point at their own files. */
export function entries(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return [{ path, entry }, ...(entry.isDirectory() ? entries(path) : [])];
  });
}

export const walk = (folder) => entries(folder).filter(({ entry }) => entry.isFile()).map(({ path }) => path).sort();

export function headOf(file) {
  const head = Buffer.alloc(8);
  const handle = openSync(file, "r");
  try {
    return head.subarray(0, readSync(handle, head, 0, 8, 0));
  } finally {
    closeSync(handle);
  }
}

export function checkMachOFolder(folder) {
  const found = [];
  const errors = [];
  for (const file of walk(folder)) {
    if (!isMachO(headOf(file))) continue;
    const name = relative(folder, file);
    try {
      found.push({ name, ...inspectMachO(readFileSync(file)) });
    } catch (error) {
      errors.push(`${name}: ${error.message}`);
    }
  }
  return { found, errors };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { found, errors } = checkMachOFolder(process.argv[2]);
  for (const { name, archs, minimum } of found) console.log(`ok  macOS ${minimum}  ${archs}  ${name}`);
  for (const error of errors) console.error(`::error::${error}`);
  if (found.length === 0) console.error("::error::no Mach-O file found");
  process.exit(errors.length || found.length === 0 ? 1 : 0);
}
