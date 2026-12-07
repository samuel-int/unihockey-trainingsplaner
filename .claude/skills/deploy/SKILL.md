---
name: deploy
description: Trainingsplaner prüfen, auf GitHub Pages veröffentlichen und die Live-Version kontrollieren. Nutzen bei «online stellen», «veröffentlichen», «deploy».
---

1. `git status` muss sauber sein. Sonst stoppen und Samuel fragen, was committet werden soll.
2. `node --check app/app.js`. Bei Fehler stoppen.
3. Prüfen, ob die Cache-Nummer in `app/sw.js` erhöht wurde, falls sich Dateien in `app/` geändert haben. Sonst erhöhen und committen.
4. Supabase muss laufen: `npx supabase projects list --output json` zeigt Status `ACTIVE_HEALTHY`. Bei `INACTIVE` oder `PAUSED` Samuel um «Resume project» im Dashboard bitten.
5. `gh auth status`. Ist `samuel-int` nicht angemeldet, Samuel `gh auth login --web` ausführen lassen.
6. `sh tools/publish.sh`. GitHub Actions nicht benutzen (Abrechnungssperre). Wird `gh-pages` abgelehnt, Branch-Schutz und Pages-Quelle prüfen, bevor etwas wiederholt wird.
7. Ein bis zwei Minuten warten, dann https://samuel-int.github.io/unihockey-trainingsplaner/sw.js abrufen und die Cache-Nummer mit `app/sw.js` vergleichen.
8. Live-Seite bei 390x844 öffnen, Konsole auf Fehler prüfen, Abgleich-Funktion (Raum) sichtbar.
9. Bericht: URL, Cache-Nummer, Konsolenfehler.

Nie die App-Adresse ändern und nie `localStorage` leeren (siehe CLAUDE.md, Datenregeln).
