#!/usr/bin/env node
// A scripted stand-in for the `fx` CLI, spoken over ACP on stdio. No model, no account, invented content only.
// It edits one file per turn, so the thread has a reply and a diff.
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const MODEL = "demo/scripted";
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const update = (sessionId, value) =>
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: value } });
const select = (id, category, currentValue, values) => ({
  id, name: id, category, type: "select", currentValue, options: values.map((value) => ({ value, name: value })),
});
const configOptions = [
  select("model", "model", MODEL, [MODEL]),
  select("mode", "mode", "full-access", ["auto", "ask", "full-access"]),
  select("effort", "thought_level", "auto", ["auto", "low", "medium", "high"]),
];
const modes = { currentModeId: "full-access", availableModes: ["auto", "ask", "full-access"].map((id) => ({ id, name: id })) };

const REPLY = `Die Begrüßung nimmt jetzt einen Namen entgegen.

- \`gruss.js\` hat einen Parameter mit Vorgabewert.
- Ein Eintrag in \`NOTIZEN.md\` hält die Änderung fest.

\`\`\`js
export const gruss = (name = "Welt") => \`Hallo, \${name}!\`;
\`\`\`
`;

const cwds = new Map();
let sessions = 0;

async function prompt(sessionId, turn, text) {
  const cwd = cwds.get(sessionId) ?? process.cwd();
  const toolCallId = `${sessionId}-edit-${turn}`;
  const file = join(cwd, "gruss.js");
  update(sessionId, {
    sessionUpdate: "tool_call", toolCallId, name: "edit", title: "gruss.js bearbeiten", kind: "edit", status: "in_progress",
    locations: [{ path: file }],
  });
  writeFileSync(file, 'export const gruss = (name = "Welt") => `Hallo, ${name}!`;\n');
  appendFileSync(join(cwd, "NOTIZEN.md"), `- Runde ${turn}: Begrüßung mit Namen\n`);
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
  // A link in the question comes back as one in the answer, as when an agent reports its dev server.
  const link = text.match(/http:\/\/localhost:\d+\S*/)?.[0];
  for (const part of (link ? `${REPLY}\nVorschau: ${link}\n` : REPLY).split(/(?<= )/)) {
    update(sessionId, {
      sessionUpdate: "agent_message_chunk", messageId: `${sessionId}-m${turn}`, content: { type: "text", text: part },
    });
  }
  return { stopReason: "end_turn" };
}

const turns = new Map();
async function handle({ id, method, params = {} }) {
  if (method === undefined) return;
  const reply = (result) => send({ jsonrpc: "2.0", id, result });
  const { sessionId } = params;
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true, audio: false, embeddedContext: true },
          mcpCapabilities: { http: true, sse: true, acp: true },
          sessionCapabilities: { list: {}, resume: {}, close: {}, systemPrompt: {} },
        },
        agentInfo: { name: "fx", title: "fx", version: "0.0.14" },
        authMethods: [],
      });
    case "session/new": {
      const created = `demo-${process.pid}-${++sessions}`;
      cwds.set(created, params.cwd);
      return reply({ sessionId: created, configOptions, modes });
    }
    case "session/load":
    case "session/resume":
      cwds.set(sessionId, params.cwd);
      return reply({ configOptions, modes });
    case "session/set_config_option":
      return reply({ configOptions });
    case "session/cancel":
      return;
    case "session/prompt": {
      const turn = (turns.get(sessionId) ?? 0) + 1;
      turns.set(sessionId, turn);
      return reply(await prompt(sessionId, turn, (params.prompt ?? []).map(({ text = "" }) => text).join(" ")));
    }
    default:
      if (id !== undefined) reply({});
  }
}

const [command] = process.argv.slice(2);
const probes = {
  "--version": "fx 0.0.14",
  status: JSON.stringify({ auth: "demo", model: MODEL }),
  models: JSON.stringify({ ids: [MODEL] }),
};
if (command in probes) console.log(probes[command]);
else if (command === "acp") {
  createInterface({ input: process.stdin }).on("line", (line) => {
    if (line.trim()) void handle(JSON.parse(line));
  });
} else process.exitCode = 2;
