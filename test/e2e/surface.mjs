// Controls that cannot work on this Mac are gone, and previews of files from a computer work on Chromium 128.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { openSettings, pair, scenario } from "./scenario.mjs";
import { until } from "./server.mjs";

/** A made-up one-page PDF with real text, a standard font and a coloured bar. */
function samplePdf(text) {
  const stream = `0.1 0.3 0.8 rg 72 640 300 40 re f\nBT /F1 24 Tf 0 g 72 700 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => {
    const at = pdf.length;
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return String(at).padStart(10, "0");
  });
  const start = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${at} 00000 n \n`).join("")}`;
  return `${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
}

// Official apps, sign-in, this Mac as a server, local editors, snapshots, adverts.
const FORBIDDEN = /T3 Connect|desktop app|Only available in|\bSSH (host|alias)|\bVS Code\b|Open in (editor|Cursor|Finder)|snapshots?\b|Guest links|Agent feedback|Triage an issue|GitHub star|Star on GitHub|\bWSL\b|Tailscale HTTPS|Local environment|Update track/i;

await scenario(async ({ step, openServer, openApp, out }) => {
  const prepare = async () => {
    const server = await openServer("Rechner Nord");
    writeFileSync(join(server.workspace, "muster.pdf"), samplePdf("Erfundenes Dokument"));
    await server.cli("project", "add", ".");
    await server.cli("thread", "start", ".", "Bitte die Begrüßung anpassen", "--provider", "demo", "--model", "codex:demo/scripted", "--title", "Begrüßung", "--wait", "--json");
    return server;
  };
  const [server, app] = await Promise.all([prepare(), openApp()]);
  const { page } = app;
  const clean = async (where, text) => {
    const line = text.split("\n").find((candidate) => FORBIDDEN.test(candidate));
    assert.equal(line, undefined, `${where} still offers: ${line}`);
  };
  const picture = (name) => page.screenshot({ path: join(out, `surface-${name}.png`) });

  await step("the start page only shows how to pair", async () => {
    await page.getByText("No computer connected").waitFor();
    await clean("the start page", await page.locator("body").innerText());
    await pair(page, server);
  });

  await step("no settings page offers what this app cannot do", async () => {
    const dialog = page.getByRole("dialog").first();
    const content = page.getByRole("region", { name: "Settings content" });
    const pages = ["general", "appearance", "chat", "diffs", "keybindings", "voice", "providers", "threads", "browser", "devices", "scheduled-tasks", "projects", "source-control", "worktrees", "connections", "access", "maintenance", "labs", "about"];
    for (const name of pages) {
      await openSettings(page, name);
      await until(`settings/${name}`, async () => (await page.evaluate(() => location.hash)).includes(name) && (await content.innerText()).length > 40);
      if (name === "labs") await page.getByRole("button", { name: "I understand" }).click();
      await clean(`settings/${name}`, await content.innerText());
    }
    for (const query of ["guest", "feedback", "tailscale", "snapshot", "update track", "floating preview", "recording frame"]) {
      await dialog.getByPlaceholder("Search").fill(query);
      await dialog.getByText("No settings found").waitFor();
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  });

  await step("neither a thread nor the command palette does", async () => {
    await page.getByText("Begrüßung", { exact: true }).first().click();
    await page.getByText("Die Begrüßung nimmt jetzt einen Namen entgegen.").first().waitFor();
    if (!(await page.getByText("Open a surface").isVisible())) await page.getByRole("button", { name: "Toggle right panel" }).first().click();
    await page.getByText("Open a surface").waitFor();
    await clean("the thread", await page.locator("body").innerText());
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByPlaceholder(/^Search commands/);
    for (const query of ["", "triage", "guest", "editor"]) {
      await palette.fill(query);
      await page.waitForTimeout(200);
      await clean(`the palette (${query})`, await page.getByRole("dialog").last().innerText());
    }
    await page.keyboard.press("Escape");
    await palette.waitFor({ state: "hidden" });
  });

  await step("shows a PDF", async () => {
    await page.getByRole("button", { name: /^Files/ }).first().click();
    await page.getByRole("treeitem", { name: "muster.pdf" }).click();
    // The text layer comes from the worker, the picture from the page: both halves of pdf.js have to work.
    await page.locator("[data-pdf-text-layer]").getByText("Erfundenes Dokument").waitFor({ state: "attached" });
    const blue = () =>
      page.locator("canvas").evaluateAll((all) => all.some((canvas) => {
        const pixels = canvas.width ? (canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data ?? []) : [];
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 60 && pixels[i + 2] > 150) count++;
        return count > 500;
      }));
    await until("the coloured bar", blue, 10_000);
    await picture("pdf");
  });
  assert.deepEqual(app.problems, [], "the UI logged errors");
});
