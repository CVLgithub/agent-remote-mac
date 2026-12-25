import { protocol } from "electron";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { APP_HOST, APP_SCHEME } from "../shared/app.ts";
import { resolveAsset } from "./assets.ts";

/** The UI needs any http(s)/ws(s) host, since the user picks the servers. Code only comes from the app. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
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

/** Must run before `app.ready`. */
export function registerSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        codeCache: true,
      },
    },
  ]);
}

export function serveApp(assetDirectory: string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return new Response(null, { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405 });
    }
    const asset = resolveAsset(assetDirectory, url.pathname);
    if (asset === null) return new Response(null, { status: 400 });
    const contents = await fs.readFile(asset.path).catch(() => null);
    if (contents === null) return new Response(null, { status: 404 });
    return new Response(request.method === "HEAD" ? null : new Uint8Array(contents), {
      headers: {
        "content-type": asset.contentType,
        "content-security-policy": CONTENT_SECURITY_POLICY,
        "x-content-type-options": "nosniff",
        // Hashed bundles never change; everything else is re-read after an app update.
        "cache-control": url.pathname.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
      },
    });
  });
}

export const webRoot = (appPath: string) => path.join(appPath, "web");
