// Electron 32 runs Chromium 128. Fails when the built web UI needs something newer.
//   node scripts/check-web.mjs [dist/web]
import { transform } from "esbuild";
import { readFileSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { walk } from "./check-macho.mjs";

// Only built-ins whose name cannot mean anything else, so there are no guesses about custom methods.
// A file that tests for the API or installs it itself is fine.
const APIS = [
  { name: "getOrInsertComputed", since: 145, use: /\.getOrInsertComputed\(/, guard: /\bprototype(\.|\[["'`])getOrInsertComputed|["'`]getOrInsertComputed["'`] ?in\b/ },
  { name: "Math.sumPrecise", since: 147, use: /\bMath\.sumPrecise\(/ },
  { name: "Uint8Array.fromBase64", since: 140, use: /\bUint8Array\.fromBase64\(/ },
  { name: "RegExp.escape", since: 136, use: /\bRegExp\.escape\(/ },
  { name: "Error.isError", since: 134, use: /\bError\.isError\(/ },
  { name: "Atomics.pause", since: 133, use: /\bAtomics\.pause\(/ },
  { name: "Intl.DurationFormat", since: 129, use: /\bnew Intl\.DurationFormat\b/ },
];
const CSS = [
  { name: "CSS if()", since: 137, use: /[:\s]if\(style\(/ },
  { name: "CSS @function", since: 139, use: /@function\s+--/ },
  { name: "CSS contrast-color()", since: 147, use: /[:\s]contrast-color\(/ },
];

// Findings that are real but cannot be fixed by the packaging. They warn instead of failing; remove them once fixed.
const PDF = "pdf.js ships without polyfills: PDF previews can fail until web/ uses pdfjs-dist's legacy build";
export const KNOWN = ["getOrInsertComputed", "Math.sumPrecise", "Uint8Array.fromBase64"].flatMap((api) =>
  [/^PdfViewer-[\w-]+\.js$/, /^pdf\.worker\.min-[\w-]+\.mjs$/].map((file) => ({ file, api, reason: PDF })),
);

const guarded = (code, { name, guard }) => {
  const dotted = name.replace(".", "\\.");
  return (guard ?? new RegExp(`typeof ${dotted}\\b|\\b${dotted}\\s*(\\?\\?=?|\\|\\|=?|&&|\\?[^.]|=(?!=))|if\\s?\\(${dotted}\\)`)).test(code);
};

/** What one file needs beyond Chromium 128. */
export async function inspectAsset(file, code) {
  if (file.endsWith(".css")) return CSS.filter(({ use }) => use.test(code)).map(({ name, since }) => ({ api: name, since }));
  const found = APIS.filter((api) => api.use.test(code) && !guarded(code, api)).map(({ name, since }) => ({ api: name, since }));
  // esbuild rewrites syntax the target lacks and warns or fails where it cannot.
  try {
    const result = await transform(code, { loader: "js", target: "chrome128", logLevel: "silent" });
    for (const warning of result.warnings.filter(({ id }) => id.startsWith("unsupported"))) found.push({ api: warning.text });
    if (/\b__using\(/.test(result.code) && !/\b__using\(/.test(code)) found.push({ api: "`using` declarations", since: 134 });
  } catch (error) {
    found.push({ api: `syntax: ${error.errors?.[0]?.text ?? error.message}` });
  }
  return found;
}

export async function checkWeb(folder, known = KNOWN) {
  const errors = [];
  const warnings = [];
  const files = walk(folder).filter((file) => /\.(m?js|css)$/.test(file));
  for (const file of files) {
    for (const { api, since } of await inspectAsset(file, readFileSync(file, "utf8"))) {
      const message = `${relative(folder, file)}: ${api}${since ? ` needs Chromium ${since}` : ""}`;
      const entry = known.find((item) => item.api === api && item.file.test(basename(file)));
      if (entry) warnings.push(`${message} (known: ${entry.reason})`);
      else errors.push(message);
    }
  }
  return { files: files.length, errors, warnings };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { files, errors, warnings } = await checkWeb(resolve(process.argv[2] ?? "dist/web"));
  for (const warning of warnings) console.log(`::warning::${warning}`);
  for (const error of errors) console.error(`::error::${error}`);
  if (files === 0) console.error("::error::no scripts or styles found");
  if (!errors.length && files) console.log(`Checked ${files} scripts and styles for Chromium 128: ${warnings.length} known findings.`);
  process.exit(errors.length || files === 0 ? 1 : 0);
}
