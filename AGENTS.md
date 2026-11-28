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
