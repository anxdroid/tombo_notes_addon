# Tombo Notes (web)

Versione web dell'app Android **Tombo Notes**: note cifrate end-to-end salvate sul tuo **Vaultwarden**,
con lo stesso formato dell'app (Markdown, checklist, disegni S Pen `.tink`, immagini con annotazioni,
note audio, allegati, note bloccate, time machine, aggiornamenti in tempo reale).

## Come funziona
- La crittografia Bitwarden avviene **nel browser** (WebCrypto + Argon2 in WebAssembly).
  L'add-on serve solo i file della web app e fa da **proxy** verso Vaultwarden: transitano dati cifrati.
- Si apre dal menu laterale di Home Assistant (Ingress, autenticazione di Home Assistant) e poi si
  accede con email e master password di Vaultwarden. Le chiavi restano solo in memoria: ricaricando
  la pagina o dopo 15 minuti di inattività serve un nuovo accesso.

## Opzioni
| Opzione | Descrizione |
|---|---|
| `vaultwarden_url` | URL di Vaultwarden raggiungibile **dall'host Home Assistant**, es. `https://vault.example.lan:7277` oppure l'URL pubblico. Obbligatoria. |
| `verify_ssl` | Verifica il certificato TLS di Vaultwarden (default `true`). Disattivala solo per certificati autofirmati in LAN. |

## Note
- Vaultwarden ≥ 1.35 richiede il campo `encryptedFor` nelle scritture: gestito.
- Il formato delle note è descritto in `docs/TOMBO_FORMAT.md` del repository dell'app
  (https://github.com/anxdroid/tombo_notes).
