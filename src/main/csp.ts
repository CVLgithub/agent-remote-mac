import { createHash } from "node:crypto";

const INLINE_SCRIPT = /<script(?![^>]*\ssrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;

/** CSP sources for the scripts written into a bundled page. The parser reads every line break as LF. */
export const inlineScriptHashes = (html: string): readonly string[] =>
  Array.from(
    html.matchAll(INLINE_SCRIPT),
    ([, code]) => `'sha256-${createHash("sha256").update(code!.replace(/\r\n?/g, "\n"), "utf8").digest("base64")}'`,
  );

/**
 * Code only comes from the app: its files, plus the scripts its own page was built with. Injected scripts
 * and event handlers in chat content never run. The UI needs any http(s)/ws(s) host, since the user picks
 * the servers; `features/connections.ts` limits frames to paired ones.
 */
export const contentSecurityPolicy = (html: string): string =>
  [
    "default-src 'self'",
    ["script-src 'self' 'wasm-unsafe-eval'", ...inlineScriptHashes(html)].join(" "),
    "connect-src 'self' blob: http: https: ws: wss:",
    "img-src 'self' blob: data: http: https:",
    "media-src 'self' blob: http: https:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "frame-src 'self' blob: http: https:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
