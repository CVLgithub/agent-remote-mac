// Removes pairing links and tokens. As a filter (stdin to stdout) or, given files, in place.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

export const redact = (text) =>
  text
    .replace(/\bhttps?:\/\/[^\s"'<>\\]*(pair|token=)[^\s"'<>\\]*/gi, "[pairing link removed]")
    .replace(/([#?&](token|ticket|code)=)[^\s"'&<>\\]+/gi, "$1[removed]")
    .replace(/\b(bearer\s+)[\w.~+/=-]{12,}/gi, "$1[removed]");

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const files = process.argv.slice(2);
  if (files.length) {
    for (const file of files.filter(existsSync)) writeFileSync(file, redact(readFileSync(file, "utf8")));
  } else {
    for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) console.log(redact(line));
  }
}
