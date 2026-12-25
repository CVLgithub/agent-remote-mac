import { protocol } from "electron";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { APP_HOST, APP_SCHEME } from "../shared/app.ts";
import { resolveAsset } from "./assets.ts";
import { contentSecurityPolicy } from "./csp.ts";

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
    const isPage = asset.contentType.startsWith("text/html");
    return new Response(request.method === "HEAD" ? null : new Uint8Array(contents), {
      headers: {
        "content-type": asset.contentType,
        "content-security-policy": contentSecurityPolicy(isPage ? contents.toString("utf8") : ""),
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
