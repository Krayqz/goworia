# Goworia

Russisch sprechen lernen mit Vera: per Mikrofon sprechen, Antwort hören, Fehler sofort korrigiert bekommen.

Adresse: https://krayqz.github.io/goworia/

## Aufbau

- `index.html`: die ganze Seite, ohne Build-Schritt. GitHub Pages liefert sie von `main` aus.
- `config.js`: öffentliche Supabase-Adresse und öffentlicher Schlüssel. Goworia hat ein eigenes Supabase-Projekt mit eigenen Konten.
- `supabase/goworia.sql`: Tabelle für Lernstand, Wörter und Fehler (eine Zeile je Konto, nur für die eigene Person lesbar) der Tageszähler und „Konto löschen“.
- `supabase/goworia.ts`: Edge Function `goworia`. Sie schickt Aufnahmen und Gespräche an Groq und hält den Schlüssel geheim.
- `sw.js`, `manifest.webmanifest`: Öffnen ohne Internet und Symbol auf dem Homescreen.

Die Stimme kommt vom Gerät (Web Speech API) und kostet nichts.

## Einrichten in Supabase

1. `supabase/goworia.sql` im SQL Editor ausführen.
2. Unter Edge Functions → Secrets anlegen: `GROQ_API_KEY` (kostenloser Schlüssel von console.groq.com). Freiwillig `GOWORIA_EMAIL`, dann dürfen nur diese Konten mit Vera sprechen.
3. Edge Function mit dem Namen `goworia` anlegen, Inhalt von `supabase/goworia.ts` einfügen, veröffentlichen.

Den Groq-Schlüssel und den `service_role`- oder `secret`-Schlüssel nie in dieses Repository schreiben: Es ist öffentlich.

4. Unter Authentication → URL Configuration als Site URL `https://krayqz.github.io/goworia/` eintragen, damit die Links in E-Mails hierher führen.

## Grenzen

- Nur angemeldete Konten können mit Vera sprechen, höchstens 400 Anfragen am Tag (`PER_DAY`). Dazu kommt das Gratis-Kontingent von Groq, das für alle Konten zusammen gilt.
- Eine Aufnahme dauert höchstens 60 Sekunden.
