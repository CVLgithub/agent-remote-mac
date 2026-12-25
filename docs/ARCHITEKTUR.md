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
| Umfang, der zu Electron 32 passen muss | rund 85.000 Zeilen in `apps/desktop/src`, geschrieben für Electron 44 | rund 1.600 Zeilen eigener Code |
| Native Module | `koffi`, `ffi-rs`, `@napi-rs/keyring`, `xa11y`, `electron-webauthn`, Clerk, jeweils für macOS 10.15 zu prüfen | keine |
| Server im Paket | muss entfernt werden | war nie drin |
| Eingriffe in T3-Code | in Startablauf, Updater, Server, Fenstern und nativen Modulen | sechs Patches, rund 200 geänderte Zeilen |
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
src/main/tunnel.ts     der Weg zu einem Port auf einem gekoppelten Rechner
src/main/port-forwards.ts  die Ports auf dem Mac, die dorthin führen
src/preload            die Brücke, die die Oberfläche sieht
src/shared             Namen der IPC-Kanäle und Konstanten
scripts                Upstream holen, bauen, paketieren, prüfen
test/contract          Typprüfung der Brücke gegen den Vertrag von T3 Code
test/unit              schnelle Tests ohne Fenster
test/e2e               Tests am laufenden Programm, mit Wegwerf-Servern und erfundenen Daten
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
- `contextIsolation` und Sandbox sind an, `nodeIntegration` ist aus. Navigation und `webview` sind blockiert, neue
  Fenster gibt es nicht. DevTools gehen im ausgelieferten Paket nur mit `AGENT_REMOTE_DEVTOOLS=1`.
- **Code:** Die CSP (`src/main/csp.ts`) erlaubt nur mitgelieferte Skripte. Die drei Skripte in der Startseite sind über
  ihre Prüfsumme erlaubt, `unsafe-inline` und `eval` nicht. Folge: Skripte in HTML-Artefakten eines Pull Requests laufen
  in der Vorschau nicht.
- **Rahmen:** Dateien und HTML-Vorschauen zeigt die Oberfläche in Rahmen, die vom gekoppelten Rechner laden. Dessen
  Adresse kennt die CSP nicht, deshalb prüft `features/connections.ts` jede Anfrage: Nur gekoppelte Rechner sind erlaubt.
  Das gilt auch für alles, was eine Vorschau nachlädt, also Skripte, Bilder, Abrufe, WebSockets und Worker. Ihre eigenen
  Skripte laufen, aber ohne Brücke, Mikrofon und Zwischenablage. Rahmen können die Dateien unter `agent-remote://app`
  lesen (GHSA-v3j7, GHSA-j84w). Über dieses Schema deshalb nie Nutzerdaten ausliefern.
- **Links** öffnen im Standardbrowser, erlaubt sind nur `http`, `https` und `mailto`, höchstens zehn in zehn Sekunden.
  Eine geöffnete HTML-Vorschau kann das auch ohne Klick auslösen, Electron 32 meldet den Unterschied nicht.
- **Weitergeleitete Ports** lauschen nur auf 127.0.0.1. Einzelheiten stehen unter „Port-Weiterleitung“.
- Erlaubte Rechte: Mikrofon, Mitteilungen, Zwischenablage. Alles andere wird abgelehnt.
- Stürzt die Oberfläche ab, lädt sie neu. Nach drei Abstürzen in einer Minute fragt die App.
- Lokale Umgebung, Updater, Telemetrie, Clerk und T3 Connect sind nicht eingebaut. Ein Test prüft, dass der
  Hauptprozess keine anderen Programme starten kann.

Das größte bleibende Risiko ist Electron 32.3.3 selbst: Es ist die letzte Version für macOS 10.15 und bekommt seit
März 2025 keine Sicherheitsupdates mehr. Deshalb zeigt die App nur eigene Inhalte und lädt keine fremden Seiten.

## Gespeicherte Daten

Alles liegt im Benutzerordner der App. Beschädigte Dateien verhindern den Start nicht.

- `connections.json`: Rechner und Zugangsdaten, verschlüsselt mit `safeStorage`. Der Schlüssel liegt im
  macOS-Schlüsselbund. `src/main/catalog.ts` überschreibt nie eine Datei, die es nicht lesen konnte:
  - Kein Zugriff auf den Schlüsselbund: Die Datei bleibt, wie sie ist. Die App sagt das und speichert bis zum Neustart nichts.
  - Datei beschädigt oder Schlüssel verloren: Die App bietet an, neu zu koppeln. Die alte Datei bleibt als
    `connections.unreadable-<Zeit>.json` liegen.
  - Leert die Oberfläche die Liste, weil sie das Format nicht kennt, bleibt die alte Datei ebenso erhalten.
- `settings.json`: Einstellungen ohne Zugangsdaten. Eine beschädigte Datei wird beiseitegelegt, es gelten die Vorgaben.
- `window.json`: Lage des Fensters. Unbrauchbare Werte werden ignoriert.
- Dazu kommen die Ordner von Chromium. Dort liegen Adressen der Rechner (Cache) und Chattexte (IndexedDB)
  unverschlüsselt, wie in jedem Browser. Zugangsdaten stehen dort nicht, `storage.mjs` durchsucht jede Datei danach.

## Verbindungen

Ein Rechner kann mehrere Wege haben, etwa LAN und Tailscale: Einstellungen → Umgebungen → Liste → Routen → Route hinzufügen,
mit einem Kopplungslink für die zweite Adresse. Die Oberfläche nimmt den ersten erreichbaren Weg und wechselt bei einem
Ausfall. Der Hauptprozess meldet das Aufwachen des Macs (`Emit.systemResume`). Dann prüft die Oberfläche die Verbindung
sofort, statt auf den nächsten Versuch zu warten.

## Port-Weiterleitung

Eine Seite, die auf dem anderen Rechner unter `localhost` läuft, wird unter `localhost` auf dem Mac erreichbar. Die
Oberfläche bietet das an vier Stellen an: Links im Chat, Links im Terminal, Server im Thread-Detailpanel und
„Weitergeleitete Ports“ in der Befehlspalette. Patch 06 lässt die Serverliste der Einstellung für Links folgen, sonst
öffnete ein Klick dort den Browser des anderen Rechners.

- `port-forwards.ts` lauscht auf 127.0.0.1, möglichst auf derselben Portnummer. Ist sie auf dem Mac belegt, nimmt es
  eine freie.
- Pro Verbindung fragt der Hauptprozess die Oberfläche nach der Tunnel-Adresse (`Emit.tunnelAccessRequest`), denn nur
  sie hat die Zugangsdaten. `tunnel.ts` nimmt die Antwort nur an, wenn sie zum Tunnel eines gekoppelten Rechners führt.
  Die Adresse enthält ein Ticket und steht deshalb in keinem Protokoll und keiner Fehlermeldung.
- Vor dem Weiterleiten schickt die App ein Zufallswort durch den Tunnel. Kommt es auf dem Mac selbst an, ist der
  „andere“ Rechner dieser Mac, und eine Weiterleitung liefe im Kreis.
- Schließen, Neuladen und Beenden des Fensters schließen alle Ports.
- Ports unter 1024 lehnt die App ab. T3 Code weicht dort auf einen freien Port aus.
- Andere Programme und Benutzerkonten auf dem Mac erreichen einen weitergeleiteten Port auch, wie bei `ssh -L`. T3 Code
  prüft dafür mit `lsof`, wem eine Verbindung gehört. Hier fehlt das, weil der Hauptprozess keine Programme starten soll.
- `ws` ist die einzige eingebundene Bibliothek. Das WebSocket von Node 20 nennt keinen Grund für eine Ablehnung und kann
  den Absender nicht bremsen.

## Mitteilungen

Die Oberfläche zeigt sie über `Notification`, wenn das Fenster nicht im Vordergrund ist. Ab Werk sind sie an, aber nur
solange es noch keine `settings.json` gibt. Ein Klick holt Fenster und Thread nach vorn, der Fokus löscht die Zahl am
Dock-Symbol. Electron 32 nutzt auf dem Mac die alte Schnittstelle `NSUserNotificationCenter`. Sie braucht weder einen
Eintrag in der `Info.plist` noch eine Apple-Signatur. Ohne Fenster gibt es keine Mitteilungen, auch wenn die App im Dock
bleibt.

## Spracheingabe

Der Mac nimmt nur auf (16 kHz, mono) und schickt den Ton an den gewählten Rechner. Der braucht ein Sprachmodell oder einen
Cloud-Anbieter. Erkennung auf dem Mac bietet die Oberfläche nicht an, weil `appleSpeech` in der Brücke fehlt.

macOS fragt beim ersten Mal nach dem Mikrofon. Nach einem Nein fragt es nie wieder. Die Oberfläche meldet dann nur
„Mikrofon blockiert“, deshalb zeigt `permissions.ts` einen Dialog, der zur passenden Systemeinstellung führt. Die
Freigabe hängt an der Ad-hoc-Signatur, nach einem Update fragt macOS also vermutlich neu.

## Eigenheiten von Chromium 128

- In Dialogen werden Bereiche mit CSS-Maske schwarz, sobald ein Element darin eine eigene Ebene bekommt
  (`will-change`, Animationen). `web/electron32.css` schaltet die Masken dort ab. Der Starttest misst den Schwarzanteil
  jedes Bildes.
- pdf.js braucht neuere Funktionen. `05-pdf-on-chromium-128.patch` nimmt deshalb dessen Legacy-Ausgabe, für die Seite und
  den Worker.

## Verträglichkeit mit Servern

Client und Server müssen dieselbe `ORCHESTRATION_PROTOCOL_VERSION` sprechen. v0.1.17 und 0.1.16-nightly.20261212.6106
nutzen beide Version 2. Passt ein Server nicht, zeigt die Oberfläche das bei diesem Rechner an, die anderen bleiben
nutzbar. Ist der Server neuer, verweist die Meldung auf Agent Remote und nicht auf die offizielle App. Die CI fährt den Starttest gegen beide Versionen aus `test/servers.json`.

## Tests am laufenden Programm

Jede Datei in `test/e2e` startet, was sie braucht, und läuft für sich. Alle nehmen `APP` und `SERVERS` wie `run.mjs`.

| Datei | Prüft |
|---|---|
| `run.mjs` | Koppeln, Chat, Diff, Dateien, Terminal, Neustart, gegen jede Serverversion |
| `connections.mjs` | zwei Wege, Ausfall, Aufwachen, Netz weg und wieder da |
| `versions.mjs` | Rechner mit älterem oder neuerem Protokoll |
| `storage.mjs` | beschädigte Dateien, gesperrter Schlüsselbund, unbekanntes Format |
| `surface.mjs` | nichts Unmögliches in der Oberfläche, PDF-Vorschau |
| `security.mjs` | eingeschleuster Code, fremde Seiten, neue Fenster, Absturzschleife |
| `ports.mjs` | Weiterleiten über Liste, Link und Befehlspalette, große und parallele Antworten, nur 127.0.0.1, Ablehnung, Stopp |
| `window.mjs` | Kontextmenü, ⌘W, Zoom, Fenster schließen und wieder öffnen, Einstellungen aus dem Menü |
| `extras.mjs` | Mitteilung, Zahl am Dock-Symbol, Klick, Aufnahme bis zum Rechner, gesperrtes Mikrofon |

`storage.mjs`, `window.mjs` und einzelne Schritte der anderen greifen über `--inspect` in den Hauptprozess ein. Das geht nur mit einem
bloßen Electron und `dist/app`, denn im Paket ist `--inspect` abgeschaltet. Dort überspringen sie diese Schritte.

In `ports.mjs` laufen App und Server auf einer Maschine. Ein Verteiler dazwischen gibt dem „anderen“ Rechner eigene
Portnummern. In `extras.mjs` antwortet ein Stellvertreter statt des Sprachmodells, und die Abfragen von macOS sind
nachgestellt.

`test/e2e/topics.sh` führt alle außer `run.mjs` aus, je zwei gleichzeitig.

## Paket und CI

`scripts/package.mjs` setzt aus dem fertigen Electron, `dist/app` und `dist/web` die App zusammen: App-Code in
`app.asar` samt Prüfsumme in der `Info.plist`, dazu Fuses (kein `ELECTRON_RUN_AS_NODE`, keine `NODE_OPTIONS`, kein
`--inspect`, Code nur aus `app.asar`). Unterschrieben und gezippt wird nur auf dem Mac, alles andere geht auch unter Linux.

- `check-app.mjs` prüft das Paket ohne Mac: jede Mach-O-Datei (x86_64, macOS 10.15), reiner Client, Fuses, Prüfsumme.
  `check-package.sh` prüft auf dem Mac zusätzlich mit `lipo`, `vtool`, `codesign` und `plutil`.
- `check-web.mjs` sucht in der Web-Oberfläche nach Syntax und APIs, die Chromium 128 nicht hat, und nach Logos von T3.
- Versionen: `CFBundleShortVersionString` ist die App-Version (`0.1.0`), `CFBundleVersion` enthält beide (`100.117` für
  App 0.1.0 mit T3 Code 0.1.17), das ZIP heißt `Agent-Remote-0.1.0-t3-0.1.17-macos10.15-x64.zip`.
- `.github/workflows/build.yml` ist wiederverwendbar (`workflow_call`) und nimmt T3-Tag und App-Version als Eingaben;
  `ci.yml` ruft ihn auf. Ein Testserver ohne Eintrag in `test/servers.json` wird nur mit `allow-api-digest` angenommen.
