# Changelog

## 0.3.0
- **Posizione**: pulsante 📍 nell'editor (GPS del browser, oppure coordinate a mano) e mappa col puntatore nella nota; clic = mappa grande.
- **Disegni**: le icone audio e posizione dei fogli (.tink v3) si vedono e al clic parte l'audio o si apre la mappa.
- Mappa OpenStreetMap: il server delle tessere vede la zona guardata. La stampa riporta la posizione come testo.

## 0.2.1
- Corretto l'elenco delle cartelle nella barra laterale, che mostrava `[object HTMLDivElement]`.
- Il campo della master password allo sblocco è compatibile con i gestori di password.

## 0.2.0
- **Stampa o salva PDF** (menu ⋮ della nota): impaginazione A4 con titoli, checklist, foto con la scrittura a
  penna e disegni.
- **Presenta e trasmetti**: la nota viene impaginata in schermate 16:9, come nell'app. Si sfoglia con le frecce, lo
  scorrimento o un clic, anche a schermo intero.
  - **Secondo schermo**: finestra sulla TV o sul proiettore collegati come schermo esteso (HDMI, Miracast, AirPlay),
    comandata dal computer.
  - **Chromecast**: "Trasmetti scheda" di Chrome sulla presentazione a schermo intero. La nota resta cifrata fuori
    dal browser e nessun URL in chiaro viene esposto in rete.

## 0.1.2
- Corretta la sovrapposizione della scrittura a penna sulle foto: il foglio dell'annotazione salvato
  dall'app può essere più alto della foto (area visibile della tela, es. 1362 contro 750), e il web lo
  stirava all'altezza dell'immagine schiacciando i tratti. Ora la scala è la stessa dell'app
  (larghezza foto / 1000 in entrambe le direzioni) e l'eccedenza viene tagliata.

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
