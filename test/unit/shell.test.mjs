// Files the app serves to its own window, the content policy, links, frames and the window's place.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { load } from "./load.mjs";

const { resolveAsset } = await load("src/main/assets.ts");
const { contentSecurityPolicy, inlineScriptHashes } = await load("src/main/csp.ts");
const { externalUrl } = await load("src/main/links.ts");
const { mayLoadInFrame } = await load("src/main/frames.ts");
const { restoreBounds } = await load("src/main/bounds.ts");
const { rateLimit } = await load("src/main/rate-limit.ts");

test("only bundled files are served", () => {
  assert.deepEqual(resolveAsset("/app/web", "/assets/a.js"), { path: "/app/web/assets/a.js", contentType: "text/javascript; charset=utf-8" });
  for (const route of ["/", "/settings/general", "/%C3%BC"]) assert.equal(resolveAsset("/app/web", route).path, "/app/web/index.html");
  assert.equal(resolveAsset("/app/web", "/a.unknown").contentType, "application/octet-stream");
  for (const bad of ["/../main.cjs", "/%2e%2e/main.cjs", "/..%2f..%2fetc/passwd.txt", "/../web-other/a.js", "/a%00.js", "/..%5cmain.cjs", "/%"]) {
    assert.equal(resolveAsset("/app/web", bad), null, bad);
  }
});

test("the content policy allows the page's own inline scripts and no others", () => {
  const hash = (code) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`;
  const html = '<script>a()\r\nb()</script><script src="/x.js"></script><script type="module" src="/y.js"></script><SCRIPT id="c">ü</SCRIPT>';
  assert.deepEqual(inlineScriptHashes(html), [hash("a()\nb()"), hash("ü")]);
  const directive = (name, page) => contentSecurityPolicy(page).split("; ").find((entry) => entry.startsWith(`${name} `));
  assert.equal(directive("script-src", html), `script-src 'self' 'wasm-unsafe-eval' ${hash("a()\nb()")} ${hash("ü")}`);
  assert.equal(directive("script-src", ""), "script-src 'self' 'wasm-unsafe-eval'");
  assert.equal(directive("object-src", ""), "object-src 'none'");
});

test("only web and mail links leave the app", () => {
  assert.equal(externalUrl("https://example.com/a?b=c#d"), "https://example.com/a?b=c#d");
  assert.equal(externalUrl("mailto:demo@example.com"), "mailto:demo@example.com");
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "agent-remote://app/", "vscode://file/x", "ssh://example.com", "https://user:pw@example.com", "https://bank.example@evil.example", "x", ""]) {
    assert.equal(externalUrl(bad), null, bad);
  }
});

test("frames show paired computers only", () => {
  const paired = new Set(["http://127.0.0.1:4000", "https://rechner.example"]);
  assert.equal(mayLoadInFrame("http://127.0.0.1:4000/api/assets/x/index.html", paired), true);
  assert.equal(mayLoadInFrame("https://rechner.example/a", paired), true);
  for (const url of ["http://127.0.0.1:4001/", "http://rechner.example/", "https://rechner.example.evil.example/", "https://rechner.example@evil.example/", "nonsense"]) {
    assert.equal(mayLoadInFrame(url, paired), false, url);
  }
  assert.equal(mayLoadInFrame("http://127.0.0.1:4000/", new Set()), false);
});

test("the window returns to its place, but never out of reach", () => {
  const screen = { x: 0, y: 25, width: 1440, height: 875 };
  const restore = (value) => restoreBounds(typeof value === "string" || value === null ? value : JSON.stringify(value), () => screen);
  const good = { x: 100, y: 80, width: 1000, height: 700 };
  assert.deepEqual(restore(good), good);
  assert.deepEqual(restore({ x: 0, y: 25, width: 9_000, height: 9_000_000_000 }), { x: 0, y: 25, width: 1440, height: 875 });
  assert.deepEqual(restore({ ...good, x: -900 }), { ...good, x: -900 }, "partly outside is fine");
  for (const bad of [
    null, "", "{", "null", "[]", "42", {}, { ...good, x: "100" }, { ...good, width: 1.5 }, { ...good, width: 10 }, { ...good, height: -700 },
    { ...good, x: 5_000 }, { ...good, y: 0 }, { ...good, y: 870 }, { ...good, x: -980 }, { ...good, x: 1e300 }, { ...good, y: null },
  ]) assert.equal(restore(bad), null, JSON.stringify(bad));
});

test("the rate limit counts within a sliding window", () => {
  let now = 0;
  const allowed = rateLimit(3, 1_000, () => now);
  assert.deepEqual([allowed(), allowed(), allowed(), allowed()], [true, true, true, false]);
  now = 999;
  assert.equal(allowed(), false);
  now = 1_000;
  assert.equal(allowed(), true);
});
