<img src="build-resources/icon.svg" width="64" height="64" alt="">

# Agent Remote (inoffiziell)

> [!CAUTION]
> **Dies ist kein offizielles T3-Projekt.**
> Agent Remote ist ein inoffizieller Port von T3 Code für macOS Catalina, ein privates Hobbyprojekt auf Basis des Quellcodes von T3 Code. Es ist nicht mit T3 Tools, Inc. verbunden und wird von dort weder unterstützt noch empfohlen oder gepflegt.
> Fehler und Fragen zu dieser App bitte nur [hier im Repo](https://github.com/CVLgithub/agent-remote-mac/issues) melden, nicht bei T3 Tools.
>
> **This is not an official T3 project.**
> Agent Remote is an unofficial port of T3 Code to macOS Catalina, a hobby project based on the T3 Code source code. It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.
> Please report problems with this app [in this repository](https://github.com/CVLgithub/agent-remote-mac/issues) only, not to T3 Tools.

Das offizielle T3 Code gibt es nur bei T3 Tools: [t3.codes](https://t3.codes) und [github.com/pingdotgg/t3code](https://github.com/pingdotgg/t3code).

Agent Remote bringt die Oberfläche von T3 Code auf macOS Catalina 10.15 (Intel) und verbindet sich mit eigenen T3-Code-Servern. Die Oberfläche stammt aus [pingdotgg/t3code](https://github.com/pingdotgg/t3code) und wird beim Bauen mit [kleinen Anpassungen](web/patches) versehen. Die Mac-Hülle darum herum ist eigener Code. Welche Version von T3 Code verwendet wird, steht in [upstream.json](upstream.json).

Die App ist ein **reiner Client**. Agenten, Terminals und Dateien laufen auf deinen anderen Rechnern. Auf dem Mac selbst läuft kein T3-Server. Du brauchst also mindestens einen Rechner mit T3 Code.

Noch nicht auf einem echten Mac mit Catalina getestet. Der automatische Starttest läuft unter Linux und auf einem Intel-Mac mit neuerem macOS.

![Chat, Terminal und Dateien, verbunden mit zwei Rechnern](docs/bilder/uebersicht.png)

*Alle Bilder stammen aus einem Test unter Linux mit erfundenen Daten.*

## Was die App kann

- Threads und Chat
- Diffs ansehen
- Terminal
- Dateien ansehen
- mehrere Rechner gleichzeitig

Extras:

- **Mitteilungen** mit Zahl am Dock-Symbol, wenn ein Thread fertig ist oder eine Antwort braucht. Ab dem ersten Start an, abschaltbar unter Einstellungen → Allgemein → Benachrichtigungen.
- **Spracheingabe** über das Mikrofon. Den Text erkennt dein verbundener Rechner, nicht der Mac. Den Rechner wählst du unter Einstellungen → Spracheingabe → „Transkribieren mit“. Er braucht einmalig ein Sprachmodell, die App bietet den Download an.
- **Port-Weiterleitung:** Eine Webseite, die auf dem anderen Rechner unter `localhost` läuft, öffnet sich im Browser des Macs. Klicke den Link im Chat an, im Terminal mit gedrückter ⌘-Taste. Weitere Ports leitest du über die Befehlspalette (⌘K) → „Weitergeleitete Ports“ weiter. Offen sind sie nur auf dem Mac selbst, bis du sie stoppst oder das Fenster schließt.

![Änderungen an einer Datei als Diff](docs/bilder/diff.png)

## Was die App nicht kann

- selbst Agenten ausführen oder Projekte auf dem Mac öffnen
- T3 Connect und Anmeldung mit Konto
- eingebaute Browser-Vorschau
- Threads in eigene Fenster ziehen und Bildschirmfotos aufnehmen
- sich selbst aktualisieren

## Download

Unter [Releases](https://github.com/CVLgithub/agent-remote-mac/releases) die Datei `Agent-Remote-…-macos10.15-x64.zip` laden. Sie ist für Intel-Macs mit macOS 10.15 oder neuer gebaut.

Prüfsumme prüfen. Dazu die `.sha256`-Datei in denselben Ordner laden und im Terminal eingeben:

```sh
cd ~/Downloads
shasum -a 256 -c Agent-Remote-*.zip.sha256
```

Es muss `OK` erscheinen. Sonst die Datei nicht öffnen.

## Erster Start

Die App hat keine Signatur von Apple, weil es kein Entwicklerkonto gibt. Catalina blockiert sie deshalb beim ersten Start.

1. ZIP öffnen und „Agent Remote“ in den Ordner „Programme“ ziehen.
2. **Rechtsklick** auf die App → **Öffnen** → im Fenster noch einmal **Öffnen**.
3. Geht das nicht: **Systemeinstellungen** → **Sicherheit & Datenschutz** → **Allgemein** → **Dennoch öffnen**.

Danach startet sie wie jede andere App.

## Rechner koppeln

1. Der Rechner mit T3 Code muss im Netz erreichbar sein. Eine dieser Möglichkeiten reicht:
   - **Heimnetz:** auf dem Rechner im Terminal `t3 up --lan` eingeben. T3 Code startet dabei vielleicht neu, laufende Agenten brechen dann ab.
   - **Tailscale:** im nächsten Schritt `t3 pair --tailscale` statt `t3 pair` eingeben.
2. Auf dem Rechner im Terminal `t3 pair` eingeben. Es erscheint ein Link. Beginnt er mit `http://127.0.0.1`, fehlt noch Schritt 1.
3. In der App auf **Kopplungslink hinzufügen** klicken. Oder: **Einstellungen** → **Umgebungen** → **Umgebung hinzufügen**.
4. Den Link einfügen.

- Der Link gilt **5 Minuten** und nur einmal.
- Jeden Rechner nur **einmal** koppeln.
- Ist ein Rechner auf mehreren Wegen erreichbar (Heimnetz und Tailscale), trägst du den zweiten Weg beim selben Rechner unter **Routen** → **Route hinzufügen** ein. Die App wechselt dann zwischen den Wegen.

![Zwei gekoppelte Rechner](docs/bilder/rechner.png)

## Welche Server passen

Jedes Release wird mit echten T3-Servern getestet. Welche Versionen das sind, steht in [test/servers.json](test/servers.json). Beim ersten Release waren es 0.1.17 und 0.1.16-nightly.20261212.6106.

App und Server müssen dieselbe Protokollversion sprechen. Passt ein Server nicht, zeigt die App das bei diesem Rechner an. Die anderen Rechner funktionieren weiter. Welche T3-Version in der App steckt, steht in [upstream.json](upstream.json) und im Namen des ZIPs.

## Updates

Updates sind halb automatisch.

1. Im Menü **Agent Remote** → **Neue Version suchen …** öffnet die Releases-Seite.
2. Neues ZIP laden.
3. Die alte App beenden und durch die neue ersetzen.

Die neue Version hat eine neue Ad-hoc-Signatur. Deshalb fragt macOS vielleicht wieder nach dem Schlüsselbund. Dann **Immer erlauben** wählen. Vielleicht ist auch wieder Rechtsklick → **Öffnen** nötig.

Der Pfeil unten in der Seitenleiste gehört nicht dazu. Er aktualisiert nach einer Rückfrage T3 Code und die Agenten auf deinen **gekoppelten Rechnern**. Sieh vorher unter [Welche Server passen](#welche-server-passen) nach, ob es Agent Remote schon mit dieser T3-Version gibt.

## Bekannte Lücken

- Nicht auf echtem Catalina getestet.
- Mitteilungen, Spracheingabe und Port-Weiterleitung sind unter Linux geprüft, die Fragen von macOS nach Mitteilungen und Mikrofon aber noch nicht.
- Nach einem Update fragt macOS vielleicht wieder nach dem Mikrofon.
- Ist das Fenster geschlossen, kommen keine Mitteilungen, und weitergeleitete Ports sind zu.
- Ports unter 1024 leitet die App nicht weiter.
- HTML-Vorschauen laden nichts aus dem Internet nach. Seiten mit fremden Skripten, Schriften oder Bildern sehen dort unvollständig aus.
- ⌘W schließt Bereiche und Terminals, aber nicht das Fenster. Das geht über den roten Knopf oder das Menü **Fenster**.

## Risiko: alte Electron-Version

Die App nutzt Electron **32.3.3** mit Chromium 128. Das ist die letzte Version für macOS 10.15. Sie bekommt seit **März 2025 keine Sicherheitsupdates** mehr. Bekannte Lücken in Chromium bleiben also offen.

Was die App dagegen tut:

- Sie zeigt nur ihre eigenen, mitgelieferten Seiten. Fremde Webseiten lädt sie nicht.
- Links öffnen in deinem Browser.
- Die Oberfläche läuft in einer Sandbox ohne Zugriff auf Node.
- Zugangsdaten liegen verschlüsselt, der Schlüssel im macOS-Schlüsselbund.

Chattexte und Adressen deiner Rechner speichert die App dagegen unverschlüsselt in ihrem Benutzerordner, wie ein Browser. Wer das nicht möchte, schaltet FileVault ein.

Trotz allem zeigt die App Texte und Dateien von deinen Rechnern an, auch HTML-Dateien mit deren eigenen Skripten. **Kopple sie nur mit eigenen Rechnern.**

## Entwicklung

Du brauchst Node 26 und pnpm 12.

```sh
npm ci
npm test              # schnelle Tests
npm run typecheck
npm run build:app     # Hauptprozess
npm run build:web     # holt T3 Code und baut die Oberfläche
```

Das Mac-Paket entsteht mit `bash scripts/package-mac.sh`. Unterschreiben und zippen geht nur auf einem Mac. Der Starttest steht in [test/e2e/run.mjs](test/e2e/run.mjs), so wie ihn [build.yml](.github/workflows/build.yml) aufruft. Aufbau und Entscheidungen stehen in [docs/ARCHITEKTUR.md](docs/ARCHITEKTUR.md).

## Neue T3-Versionen

Ein Workflow sucht täglich nach einem neuen stabilen Release von T3 Code. Er baut und prüft die App damit. Nur wenn alles klappt, veröffentlicht er ein neues Release. Sonst legt er hier ein Issue an.

GitHub schaltet geplante Workflows ab, wenn ein öffentliches Repo **60 Tage** ohne Aktivität ist. Der Workflow versucht das zu verhindern, sicher ist das nicht. Wieder einschalten:

```sh
gh workflow enable update.yml
```

Mehr dazu, auch zum Testen und zu Releases von Hand: [docs/UPDATES.md](docs/UPDATES.md).

## Lizenz und Marken

- Der eigene Code steht unter der [MIT-Lizenz](LICENSE).
- Die Oberfläche basiert auf dem Quellcode von T3 Code, Copyright (c) 2026 T3 Tools Inc., ebenfalls unter der [MIT-Lizenz](LICENSES/T3-Code-MIT.txt).
- „T3 Code“ und „T3 Tools“ sind Marken von T3 Tools, Inc. Die Namen stehen hier nur, um Herkunft und Kompatibilität zu beschreiben. Name und Icon von Agent Remote sind eigene, Logos von T3 werden nicht verwendet.
