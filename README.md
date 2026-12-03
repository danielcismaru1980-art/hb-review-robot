# Robot review-uri – Hanu' Berarilor Casa Soare

Rulează în fiecare seară (23:40, ora României) pe GitHub Actions, gratuit.

1. Deschide pagina Google Maps a localului (`config.json`), sortează „Cele mai noi”.
2. Citește recenziile până la **semnul** lăsat la rularea anterioară (`data/state.json` → `mark`).
3. Adaugă recenziile noi în `data/reviews.json` (păstrează ultimele 120 de zile).

Aplicația „Concursul Ospătarilor” citește `data/reviews.json` la deschidere și apoi din oră în oră.

- Rulare manuală: tabul **Actions** → „Robot review-uri” → **Run workflow**.
- Dacă o rulare eșuează, motivul apare în `data/state.json` (`error`) și captura în `data/eroare.png`.
