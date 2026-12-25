# Architektur

Agent Remote ist ein inoffizieller Port von T3 Code für macOS 10.15 (Intel). Die App ist ein reiner Client: Agenten,
Terminals und Dateien liegen auf den Rechnern, mit denen sie gekoppelt ist.

## Entscheidung

Zwei Wege standen zur Wahl:

- **A:** die offizielle Desktop-App (`apps/desktop`) per Patches auf Electron 32 bringen.
- **B:** ein eigener schlanker Hauptprozess, der die fast unveränderte Web-Oberfläche ausliefert und nur die nötigen
  Teile der Brücke `DesktopBridge` umsetzt.

Gewählt ist **B**. Ausschlaggebend war die Machbarkeitsprüfung mit T3 Code v0.1.17:

| | A | B |
|---|---|---|
| Umfang, der zu Electron 32 passen muss | rund 85.000 Zeilen in `apps/desktop/src`, geschrieben für Electron 44 | rund 1.000 Zeilen eigener Code |
| Native Module | `koffi`, `ffi-rs`, `@napi-rs/keyring`, `xa11y`, `electron-webauthn`, Clerk, jeweils für macOS 10.15 zu prüfen | keine |
| Server im Paket | muss entfernt werden | war nie drin |
| Eingriffe in T3-Code | in Startablauf, Updater, Server, Fenstern und nativen Modulen | vier Patches, zusammen rund 320 Zeilen |
| Bricht bei neuen Versionen | häufig, weil Startablauf und Updater oft geändert werden | an wenigen Stellen, und die Prüfungen melden es |

B funktioniert, weil die Oberfläche fehlende Einträge der Brücke selbst erkennt und die zugehörigen Bedienelemente
ausblendet, und weil T3-Server Anfragen von fremden Ursprüngen mit Bearer-Token annehmen.

## Aufbau

```
upstream.json          fest eingetragener T3-Tag samt Commit
web/patches            Patches für die Web-Oberfläche
web/overlay            ersetzte Dateien (Logo, Manifest)
web/electron32.css     Korrekturen für Chromium 128, werden an die Stildatei angehängt
src/main               Hauptprozess: Fenster, Rechte, eigenes Schema, IPC
src/main/features      je Aufgabe eine Datei: Verbindungen, Einstellungen, System, Ports
src/preload            die Brücke, die die Oberfläche sieht
src/shared             Namen der IPC-Kanäle und Konstanten
scripts                Upstream holen, bauen, paketieren, prüfen
test/contract          Typprüfung der Brücke gegen den Vertrag von T3 Code
test/unit              schnelle Tests ohne Fenster
test/e2e               Starttest mit Wegwerf-Servern und erfundenen Daten
```

Der Build holt den T3-Tag in einen eigenen Ordner, legt Overlay und Patches darüber, baut die Oberfläche nach
`dist/web` und setzt den Ordner wieder zurück. Im Repo liegt keine Kopie von T3 Code.

## Schnittstellen

- **Feature:** Jede Datei in `src/main/features` exportiert eine Funktion `Feature`, die einen `AppContext` bekommt
  (`src/main/context.ts`). Darüber registriert sie IPC-Kanäle, sendet Ereignisse und räumt beim Beenden auf.
- **IPC:** Die Kanalnamen stehen in `src/shared/channels.ts`. `handle` nimmt nur Aufrufe aus dem Hauptrahmen des
  eigenen Fensters an und prüft jede Eingabe mit einer Funktion aus `src/main/validate.ts`.
- **Brücke:** `src/preload/bridge.ts` setzt um, was der Client braucht. Alles andere fehlt oder meldet „nicht
  verfügbar“. `test/contract/bridge.ts` hält fest, welche Einträge absichtlich fehlen. Ändert T3 den Vertrag, schlägt
  `npm run check:contract` fehl.

## Sicherheit

- Das Fenster lädt nur `agent-remote://app`. Dahinter liegen ausschließlich mitgelieferte Dateien.
- `contextIsolation` und Sandbox sind an, `nodeIntegration` ist aus. Navigation, neue Fenster und `webview` sind blockiert.
- Links öffnen im Standardbrowser, erlaubt sind nur `http`, `https` und `mailto`.
- Erlaubte Rechte: Mikrofon, Mitteilungen, Zwischenablage. Alles andere wird abgelehnt.
- Zugangsdaten verschlüsselt `safeStorage`, der Schlüssel liegt im macOS-Schlüsselbund. Ohne Schlüsselbund speichert
  die App nichts.
- Lokale Umgebung, Updater, Telemetrie, Clerk und T3 Connect sind nicht eingebaut. Ein Test prüft, dass der
  Hauptprozess keine anderen Programme starten kann.

Das größte bleibende Risiko ist Electron 32.3.3 selbst: Es ist die letzte Version für macOS 10.15 und bekommt seit
März 2025 keine Sicherheitsupdates mehr. Deshalb zeigt die App nur eigene Inhalte und lädt keine fremden Seiten.

## Eigenheiten von Chromium 128

- In Dialogen werden Bereiche mit CSS-Maske schwarz, sobald ein Element darin eine eigene Ebene bekommt
  (`will-change`, Animationen). `web/electron32.css` schaltet die Masken dort ab. Der Starttest misst den Schwarzanteil
  jedes Bildes.

## Verträglichkeit mit Servern

Client und Server müssen dieselbe `ORCHESTRATION_PROTOCOL_VERSION` sprechen. v0.1.17 und 0.1.16-nightly.20261212.6106
nutzen beide Version 2. Passt ein Server nicht, zeigt die Oberfläche das bei diesem Rechner an, die anderen bleiben
nutzbar. Die CI fährt den Starttest gegen beide Versionen aus `test/servers.json`.

## Paket und CI

`scripts/package.mjs` setzt aus dem fertigen Electron, `dist/app` und `dist/web` die App zusammen: App-Code in
`app.asar` samt Prüfsumme in der `Info.plist`, dazu Fuses (kein `ELECTRON_RUN_AS_NODE`, keine `NODE_OPTIONS`, kein
`--inspect`, Code nur aus `app.asar`). Unterschrieben und gezippt wird nur auf dem Mac, alles andere geht auch unter Linux.

- `check-app.mjs` prüft das Paket ohne Mac: jede Mach-O-Datei (x86_64, macOS 10.15), reiner Client, Fuses, Prüfsumme.
  `check-package.sh` prüft auf dem Mac zusätzlich mit `lipo`, `vtool`, `codesign` und `plutil`.
- `check-web.mjs` sucht in der Web-Oberfläche nach Syntax und APIs, die Chromium 128 nicht hat.
- Versionen: `CFBundleShortVersionString` ist die App-Version (`0.1.0`), `CFBundleVersion` enthält beide (`100.117` für
  App 0.1.0 mit T3 Code 0.1.17), das ZIP heißt `Agent-Remote-0.1.0-t3-0.1.17-macos10.15-x64.zip`.
- `.github/workflows/build.yml` ist wiederverwendbar (`workflow_call`) und nimmt T3-Tag und App-Version als Eingaben;
  `ci.yml` ruft ihn auf. Ein Testserver ohne Eintrag in `test/servers.json` wird nur mit `allow-api-digest` angenommen.
