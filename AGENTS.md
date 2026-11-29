# AGENTS.md — Tombo Notes add-on (Home Assistant)

Registro per agenti e sviluppatori: ogni azione e scelta va annotata qui, in italiano.
Progetto collegato: app Android https://github.com/anxdroid/tombo_notes (formato in `docs/TOMBO_FORMAT.md`).

## Architettura (2026-11-28)
- **E2E nel browser:** l'add-on non decifra nulla. La web app (vanilla JS, moduli ES, nessun bundler)
  implementa la crittografia Bitwarden con WebCrypto: PBKDF2, HKDF-Expand, AES-256-CBC+HMAC,
  RSA-OAEP SHA-1/SHA-256, item key, EncArrayBuffer degli allegati. Argon2id con hash-wasm 4.12.0
  (vendorizzato, MIT; serve `'wasm-unsafe-eval'` nella CSP).
- **nginx** serve `web/` sulla porta di Ingress 8099 (accetta solo 172.30.32.2) e fa da proxy
  `/vw/` → `vaultwarden_url`: stesso origine (niente CORS), WebSocket per `/notifications/hub`,
  `client_max_body_size 110m`.
  - DNS risolto **a richiesta** (`resolver` da /etc/resolv.conf + variabile): l'add-on parte anche se
    Vaultwarden non è ancora raggiungibile.
  - **`proxy_ssl_verify_depth 4`**: con il default 1 la catena di un certificato pubblico (Let's Encrypt)
    falliva con "unable to get local issuer certificate".
- Gli URL degli allegati restituiti da Vaultwarden (basati sul suo DOMAIN) vengono riscritti sul proxy
  (`/attachments/...`).
- Client: `client_id=web`, `deviceType=9`, deviceIdentifier per browser in localStorage; scritture con
  `encryptedFor` e `lastKnownRevisionDate`.
- Le chiavi restano solo in memoria: ricaricare la pagina = nuovo login; blocco dopo 15 minuti di
  inattività. In localStorage solo email, deviceId, vista e ordinamento.

## Funzionalità v0.1.0
Login + 2FA (TOTP/email); sidebar con cartelle ad albero, organizzazioni/collezioni, preferiti, bloccate,
condivise, cestino; ricerca senza accenti; griglia/elenco; ordinamento; editor con modalità lettura
(checklist cliccabili) e modifica (Markdown + toolbar + anteprima live); immagini inline con annotazione
`annot-<id>.tink` sovrapposta; note audio (MediaRecorder: AAC/MP4 se supportato, altrimenti WebM/Opus,
sempre nel file `audio-<id>.m4a` come l'app); allegati (upload/download); rendering dei disegni `.tink`
v1/v2 (pressione → spessore come la penna Tombo); nota bloccata (master password); time machine
compatibile con `__tombo_history.json` (visualizza, ripristina, registra "before-edit"/"save"/"before-restore");
tempo reale via SignalR con merge a tre vie (porting di TextMerge.kt); presenza degli altri in sola lettura.

## Verifiche fatte
- Decoder `.tink` validato con Node su 5 disegni reali (fino a 17 tratti / 12.884 punti).
- Moduli della web app eseguiti con Node contro Vaultwarden 1.37.5 reale: login, sync, decifratura di note
  con disegni/immagini/annotazioni/audio, creazione con item key, modifica, allegato, eliminazione.
- Immagine Docker costruita con `ghcr.io/home-assistant/aarch64-base:3.20`; `nginx -t` OK; proxy testato
  con verifica TLS fino al prelogin del server reale.
- **Non ancora verificato:** esecuzione dentro Home Assistant (Ingress, bashio/options), UI in un browser
  reale, WebSocket attraverso Ingress.

## Prossimi passi
- Disegno da web (Pointer Events con pressione → encoder `.tink`: gzip + protobuf, il formato è noto).
- Pubblicazione della propria presenza; condivisione (organizzazioni/inviti); gestione cartelle (rinomina).

## 0.1.1 — editor a blocchi (2026-11-28)
- Segnalazione dell'utente (prova su Chrome dentro HA): in "Modifica" compariva una textarea con il Markdown
  grezzo, comprese le righe `[[ink:…]]`/`[[img:…]]`/`[[audio:…]]` ("non è bellissimo").
- Sostituita con un editor a blocchi come `NoteBlocks` dell'app: `ed.blocks` (con chiave stabile), una
  textarea auto-dimensionata per riga di testo, prefisso casella/pallino, stile per H1–H3; i blocchi media
  vengono renderizzati (disegno, foto con annotazione, audio) con azioni ↑ ↓ 🗑. Toolbar sul blocco corrente
  (i pulsanti non rubano il focus); immagini e audio inseriti sotto la riga corrente.
  `editorContent()`/`setEditorContent()` serializzano e riparsano (riusando le chiavi dei blocchi invariati)
  per salvataggio, merge in tempo reale e ripristino dalla time machine.
- Verifica in Chrome: l'add-on gira in HA via Ingress (iframe same-origin), console pulita (gli unici errori
  vengono dall'estensione Bitwarden), Argon2/WebCrypto/DecompressionStream disponibili. Il login nella scheda
  dell'agente non viene fatto dall'agente (master password su servizio reale: la inserisce l'utente).

## 0.1.2 — annotazioni su foto (2026-11-28)
- Segnalazione utente: la scritta sulla foto non coincideva con l'app. Verifica su dati reali: foto 2048×1536
  (altezza attesa del foglio 750), foglio `annot-*.tink` salvato con altezza 1362, tratti tra y 206 e 697.
  Il web impostava l'overlay a `height:100%`, schiacciando 1362 in 750. Ora `renderTink(..., {logicalHeight})`
  usa 1000 × altezza/larghezza della foto e la stessa scala in verticale; l'overlay non è più stirato.

## Stampa e trasmissione (0.2.0, 2026-11-29)
- Regola del proprietario: **ogni funzione deve esistere su Android, iOS e web**.
- `web/js/present.js`:
  - `snapshot()` decifra i media e li converte in data URL. Le foto hanno l'annotazione fusa con la stessa scala
    dell'app; i disegni sono ritagliati.
  - `printNote()` usa `#print-root` con `@media print` (A4) e `window.print()`.
  - `present()` impagina un palco 1920×1080 con le colonne CSS (colonna 1728 + spazio 192 = una schermata),
    scalato per riempire lo schermo. Si sfoglia con tastiera, clic, scorrimento o pulsanti; c'è lo schermo intero.
  - Secondo schermo: `window.open` di una finestra about:blank (stessa origine, contenuto scritto dall'opener)
    posizionata con la Window Management API (`getScreenDetails`) quando consentita; nell'iframe di Home Assistant
    di solito non lo è, quindi la finestra si trascina a mano.
- Chromecast: nessun Cast SDK. Il ricevitore dovrebbe scaricare la nota in chiaro da un URL, contro l'E2E; si usa
  "Trasmetti scheda" di Chrome sulla presentazione.
- Verifica: sintassi dei moduli con Node. Prova visiva da fare su Home Assistant dopo l'aggiornamento: il server
  locale di prova non era raggiungibile da Chrome.

- 2026-11-29 — Sblocco: `autocomplete="current-password"` sul campo della master password (il login lo aveva già).

- 2026-11-29 — v0.2.1: la barra laterale mostrava `[object HTMLDivElement],` sotto "Cartelle" perché l'albero (array annidati) veniva passato a `replaceChildren`, che converte in stringa. Ora `tree()` restituisce un array piatto, usato con spread, e `h()` appiattisce in profondità.

- 2026-11-29 — v0.3.0: `map.js` (mappa a tessere OSM), blocco `geo`, decoder `.tink` v3 con icone cliccabili, pulsante 📍; CSP `img-src` con tile.openstreetmap.org. Il web non crea disegni: le icone non si aggiungono dal web.

## PAUSA DEL PROGETTO — 2026-11-29
Tutto pubblicato, nessuna modifica locale in sospeso. Verbale completo, cose da riprendere e ambiente nel `AGENTS.md` del repository Android
(`TomboNotes`, sezione "PAUSA DEL PROGETTO"). Da qui: vedi le sezioni precedenti per i dettagli di questa piattaforma.
