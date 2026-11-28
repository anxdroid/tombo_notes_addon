# Changelog

## 0.1.1
- Editor a blocchi come nell'app: niente Markdown visibile in modifica. Ogni riga è un campo con il
  proprio stile (titolo, elenco, checklist con casella), disegni/foto/audio restano visualizzati con
  comandi sposta su/giù/elimina. Invio continua l'elenco (su voce vuota ne esce), Backspace a inizio
  riga toglie lo stile e poi unisce con la riga sopra, frecce tra le righe, incolla di più righe.

## 0.1.0
- Prima versione: login (PBKDF2/Argon2id, 2FA TOTP/email), cartelle, collezioni, preferiti, cestino,
  ricerca, griglia/elenco, ordinamento; editor Markdown con anteprima, checklist cliccabili, immagini
  (con annotazioni a penna), note audio (registrazione e riproduzione), allegati; visualizzazione dei
  disegni `.tink`; nota bloccata; time machine (versioni, ripristino); aggiornamenti in tempo reale con
  merge a tre vie; blocco per inattività.
