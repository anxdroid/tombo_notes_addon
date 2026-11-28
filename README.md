# Tombo Notes — add-on per Home Assistant

Repository di add-on per Home Assistant con **Tombo Notes (web)**: la versione web dell'app Android
[Tombo Notes](https://github.com/anxdroid/tombo_notes), note cifrate end-to-end su Vaultwarden.

## Installazione
1. Home Assistant › **Impostazioni › Componenti aggiuntivi › Store dei componenti aggiuntivi**
   › menu ⋮ › **Repository** › aggiungi `https://github.com/anxdroid/tombo_notes_addon`.
2. Installa **Tombo Notes**.
3. In **Configurazione** imposta `vaultwarden_url` (URL di Vaultwarden raggiungibile da Home Assistant).
4. Avvia l'add-on e attiva **Mostra nella barra laterale**.

## Struttura
```
repository.yaml              metadati del repository di add-on
tombo_notes/
  config.yaml build.yaml     manifest dell'add-on (Ingress su porta 8099)
  Dockerfile                 base HA + nginx
  rootfs/run.sh              legge le opzioni, genera nginx, avvia
  rootfs/etc/nginx/          template: web app + proxy /vw/ → Vaultwarden (DNS a runtime, TLS verificato)
  web/                       web app statica (vanilla JS, nessun build step)
    js/crypto.js             crittografia Bitwarden (WebCrypto)
    js/api.js js/vault.js    API Vaultwarden, sessione, note, allegati
    js/markdown.js           formato blocchi Tombo + merge a tre vie
    js/tink.js               lettura e rendering dei disegni .tink (gzip + protobuf Ink)
    js/push.js               tempo reale (SignalR/MessagePack su WebSocket)
    js/history.js            time machine
    js/vendor/               hash-wasm 4.12.0 (Argon2id, MIT)
```
Vedi `AGENTS.md` per decisioni, verifiche e prossimi passi.
