# Unihockey-Trainingsplaner

Ausführliche Übergabe: `UEBERGABE.md` (lokal, nicht im Git). Sprache der App und der Texte: Deutsch, Schweizer Schreibweise, durchgehend «Du».

## Externe Dienste

- GitHub-CLI `gh` ist installiert und als `samuel-int` angemeldet. Prüfen mit `gh auth status`.
- Supabase-CLI läuft über `npx supabase` (nicht global installiert). Projekt-Ref: `pkalqhbueopztvznxukj`. Prüfen mit `npx supabase projects list`.
- Zeigt ein Browser eine Anmeldeseite (Supabase, GitHub), sofort stoppen und Samuel bitten, sich anzumelden. Nicht warten, nicht wiederholen. Passwörter und Tokens gibt Claude nie ein.
- Supabase lieber per CLI oder Management-API als per Dashboard-Automation. Token kommt aus der Umgebungsvariable `SUPABASE_ACCESS_TOKEN`, nie in eine Datei.
- Das Projekt im Free-Plan wird nach einer Woche ohne Aktivität pausiert. Status `INACTIVE` heisst: Samuel muss im Dashboard «Resume project» klicken (vorher «Download backups»). Der Keep-alive `tools/keepalive.mjs` verhindert das.

## Veröffentlichen

- Nur über `sh tools/publish.sh` (Branch `gh-pages`). Arbeitsstand muss committet sein.
- GitHub Actions nicht benutzen: Das Konto hat eine Abrechnungssperre.
- Nach dem Veröffentlichen die Live-Adresse prüfen: https://samuel-int.github.io/unihockey-trainingsplaner/ , `sw.js` muss die neue Cache-Nummer zeigen.
- Die Adresse der App nie ändern (Konto, Repo-Name, Pfad): localStorage hängt daran.
- Skill dafür: `/deploy`.

## Datenregeln (verbindlich)

- Speicherschlüssel `unihockey-planer.v1` nie ändern, bestehende Felder in `DB` nie löschen oder umbenennen. Neue Felder nur ergänzen, mit Rückfallwert.
- `DB.spaces`, `DB.me`, `DB.club`, Admin- und Funktionärsschlüssel, `DB.activeRole` sind unantastbar. Formate `e1.`, `w1.`, `#j=`, `#f=` bleiben lesbar.
- Supabase: SQL nur ergänzend (`create or replace`, `add column if not exists`). Nie Tabellen oder Spalten mit Daten löschen, nie `supabase.sql` auf dem echten Server neu ausführen.
- Service Worker: nur die Cache-Nummer in `app/sw.js` erhöhen, neue Dateien in `FILES` eintragen.
- Keine Monetarisierung (Zusage gegenüber swiss unihockey).

## Prüfen

- `node --check app/app.js`, dann Vorschau auf Handy-Breite (390x844) durchklicken und Konsole prüfen. Die App wird am Handy in der Halle benutzt, nicht am Desktop.
- Hallenmodus: Zurück-Taste muss Scrollposition und Kontext behalten.
- Alle Texte in der App im «Du».
- Abgleich (Mannschaftsraum) nur mit zwei getrennten Browser-Profilen oder Geräten als fertig melden.
- In Web-Oberflächen immer bis ganz nach unten scrollen, bevor etwas als «fehlt» gemeldet wird. Nach dem Speichern von Einstellungen neu laden und prüfen, ob sie übernommen wurden.
