# Updates und Releases

## Was der Update-Workflow tut

[update.yml](../.github/workflows/update.yml) läuft jeden Tag um 05:23 UTC. Die Logik steht in
[scripts/update.mjs](../scripts/update.mjs).

1. Er sucht das neueste stabile Release von T3 Code. Nightlies, Drafts und Prereleases zählen nicht. Er geht nie auf eine
   ältere Version zurück.
2. Gibt es ein neueres, baut und prüft [build.yml](../.github/workflows/build.yml) die App damit.
3. Nur wenn alles gelingt: Commit auf `main` (`upstream.json`, App-Version um eine Patch-Stufe höher,
   `test/servers.json`), Git-Tag und GitHub-Release mit ZIP und `.sha256`.
   In `test/servers.json` stehen die Server-Versionen, mit denen jedes Release getestet wird, höchstens die vier neuesten.
4. Scheitert etwas, legt er ein Issue an. Es gibt nur eines pro T3-Version. Diese Version baut er erst wieder, wenn sich
   `main` geändert hat. Scheitert schon die Suche nach dem Release, gibt es auch ein Issue, der Workflow versucht es dann
   aber jeden Tag wieder.

Ändert sich `main` während eines Laufs, wird nichts veröffentlicht. Der nächste Lauf baut neu. Es gibt keinen Force-Push.

Der Job, der den Code von T3 Code baut, darf im Repo nur lesen. Schreiben dürfen nur die Jobs, die danach kommen.

Commits des Workflows starten keine CI. Die Prüfungen liefen schon vorher.

## Von Hand starten

Der Workflow muss dafür auf `main` liegen.

| Eingabe | Wirkung |
|---|---|
| `mode=dry-run` (Vorgabe) | baut und prüft, schreibt nichts. Die Release-Beschreibung steht in der Zusammenfassung des Laufs |
| `mode=test-release` | zusätzlich ein Prerelease `v<Version>-test.<Lauf>`. `main` bleibt unverändert |
| `mode=release` | wie der tägliche Lauf |
| `force=true` | baut auch ohne neuere T3-Version |
| `tag=v0.1.18` | nimmt dieses stabile Release statt des neuesten |
| `inject-failure=true` | baut mit einem falschen T3-Commit, der Lauf scheitert und legt ein `[Test]`-Issue an |

Fehlerfall ausprobieren:

```sh
gh workflow run update.yml -f inject-failure=true
```

Erfolgsfall ausprobieren. Er schließt auch das `[Test]`-Issue:

```sh
gh workflow run update.yml -f mode=test-release -f force=true
```

Danach aufräumen (`<N>` steht im Namen des Prereleases):

```sh
gh release delete v0.1.1-test.<N> --cleanup-tag --yes
```

## Wenn ein Update scheitert

- Im Issue stehen Job, Schritt, die letzten Logzeilen und der Link zum Lauf.
- Ursache auf `main` beheben. Der nächste Lauf baut dann neu.
- War es nur ein Aussetzer: `gh workflow run update.yml -f mode=release -f force=true`.
- Spricht die neue T3-Version ein neues Protokoll, scheitert der Starttest mit den alten Servern. Dann die alten Einträge
  in `test/servers.json` entfernen. Die neue App passt dann nicht mehr zu alten Servern.
- Scheitert erst das allerletzte Veröffentlichen auch beim dritten Versuch, liegt der Commit schon auf `main` und das Release als Entwurf auf
  GitHub. Den Entwurf auf der Releases-Seite von Hand veröffentlichen.

## Release ohne neue T3-Version

[release.yml](../.github/workflows/release.yml) veröffentlicht den Stand im Repo mit denselben Prüfungen und demselben
Text. Entweder einen Tag pushen oder den Workflow starten:

```sh
git tag v0.2.0 && git push origin v0.2.0
gh workflow run release.yml -f tag=v0.2.0
```

Ein Tag mit Zusatz wie `v0.2.0-test.1` ergibt ein Prerelease. Die App-Version ist dann `0.2.0`.

## Die 60-Tage-Regel

GitHub schaltet geplante Workflows in öffentlichen Repos ab, wenn das Repo
[60 Tage lang ohne Aktivität](https://docs.github.com/actions/managing-workflow-runs/disabling-and-enabling-a-workflow)
war. Jedes Update erzeugt einen Commit und ist damit Aktivität.

Zusätzlich aktiviert der tägliche Lauf sich selbst neu über die GitHub-API. GitHub sichert nicht zu, dass das die
60 Tage neu beginnen lässt. Verlass dich nicht darauf. So schaltest du ihn wieder ein:

```sh
gh workflow enable update.yml
```

Oder auf GitHub: **Actions** → **Update T3 Code** → **Enable workflow**.
