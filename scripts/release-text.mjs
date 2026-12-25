// Title and description of every release, whichever workflow makes it.
export const DISCLAIMER =
  "Inoffizieller Port von T3 Code, kein offizielles T3-Projekt. Nicht mit T3 Tools, Inc. verbunden. / Unofficial port of T3 Code, not affiliated with T3 Tools, Inc.";

export const releaseTitle = (app) => `Agent Remote ${app}`;

export function releaseNotes({ t3, electron, sha256, zip, repository, note }) {
  return [
    DISCLAIMER,
    "",
    ...(note ? [`**${note}**`, ""] : []),
    "| | |",
    "|---|---|",
    `| T3 Code | ${t3} |`,
    `| Electron | ${electron} |`,
    "| System | macOS 10.15 Catalina oder neuer, Intel |",
    `| SHA-256 | \`${sha256}\` |`,
    "",
    "## Erster Start",
    "",
    `1. \`${zip}\` laden. Prüfsumme vergleichen: \`shasum -a 256 ${zip}\`.`,
    "2. ZIP öffnen und „Agent Remote“ in den Ordner „Programme“ ziehen.",
    "3. Rechtsklick auf die App, dann „Öffnen“. Die App hat nur eine Ad-hoc-Signatur.",
    "4. Geht das nicht: Systemeinstellungen → Sicherheit → „Dennoch öffnen“.",
    "5. Auf dem T3-Rechner `t3 pair` ausführen und den Link in der App unter „Kopplungslink hinzufügen“ einfügen.",
    "",
    `Mehr in der README: https://github.com/${repository}#readme`,
    "",
    `Änderungen in T3 Code ${t3}: https://github.com/pingdotgg/t3code/releases/tag/v${t3}`,
    "",
  ].join("\n");
}
