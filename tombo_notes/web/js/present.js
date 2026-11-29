// Stampa e presentazione della nota (stessa impaginazione dell'app Android: schermate 16:9 da 1920×1080).
// - Stampa: contenitore #print-root e foglio di stile @media print; window.print() (anche "Salva come PDF").
// - Presentazione: schermate impaginate con le colonne CSS, a schermo intero; da duplicare con "Trasmetti
//   scheda" di Chrome (Chromecast) o con Miracast/AirPlay in duplicazione.
// - Secondo schermo: finestra sullo schermo esteso (Window Management API dove disponibile), comandata da qui.
// Il contenuto decifrato non lascia mai il browser: nessun URL in chiaro per il Chromecast.
import * as MD from "./markdown.js";
import { decodeTink, renderTink } from "./tink.js";

const W = 1920, H = 1080, M = 96, PITCH = W; // larghezza schermata = colonna (1728) + spazio (192)

function el(doc, tag, attrs = {}, ...children) {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

const loadImage = (src) => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = src; });

/** Disegno ritagliato → data URL PNG. */
async function inkDataUrl(bytes) {
  const doc = await decodeTink(bytes);
  const c = document.createElement("canvas");
  c.width = 1400;
  renderTink(c, doc, { crop: true, maxHeightRatio: 4 });
  return c.toDataURL("image/png");
}

/** Foto con l'annotazione fusa sopra (stessa scala dell'app) → data URL JPEG. */
async function photoDataUrl(photoBytes, annotBytes) {
  const url = URL.createObjectURL(new Blob([photoBytes], { type: "image/jpeg" }));
  try {
    const img = await loadImage(url);
    const c = document.createElement("canvas");
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    if (annotBytes) {
      const doc = await decodeTink(annotBytes);
      const o = document.createElement("canvas");
      o.width = img.naturalWidth;
      renderTink(o, doc, { crop: false, logicalHeight: doc.width * img.naturalHeight / img.naturalWidth });
      g.drawImage(o, 0, 0, c.width, c.height);
    }
    return c.toDataURL("image/jpeg", 0.88);
  } finally { URL.revokeObjectURL(url); }
}

/**
 * Nota → blocchi pronti da mostrare (media già decifrati e convertiti in data URL).
 * Ogni blocco: { kind, text?, checked?, src? }.
 */
export async function snapshot(note, readAttachment) {
  const blocks = MD.parse(note.content || "");
  const out = [];
  for (const b of blocks) {
    try {
      if (b.kind === "ink") {
        const bytes = await readAttachment(note, MD.inkFile(b.id));
        if (bytes) out.push({ kind: "picture", src: await inkDataUrl(bytes) });
      } else if (b.kind === "img") {
        const bytes = await readAttachment(note, MD.imgFile(b.id));
        const annot = await readAttachment(note, MD.annotFile(b.id)).catch(() => null);
        if (bytes) out.push({ kind: "picture", src: await photoDataUrl(bytes, annot) });
      } else if (b.kind === "audio") {
        out.push({ kind: "p", text: "🎤 Nota audio" });
      } else if (b.kind === "geo") {
        out.push({ kind: "p", text: `📍 ${b.label || "Posizione"} (${b.lat.toFixed(5)}, ${b.lon.toFixed(5)})` });
      } else out.push(b);
    } catch { /* media non disponibile: saltato */ }
  }
  return { title: note.title || "Nota senza titolo", blocks: out };
}

/** Nodi DOM della nota (titolo + blocchi) nel documento indicato (anche quello di una finestra separata). */
function renderInto(doc, snap) {
  const nodes = [el(doc, "h1", { class: "p-title" }, snap.title)];
  let list = null;
  for (const b of snap.blocks) {
    const inline = () => doc.importNode(MD.inline(b.text || ""), true);
    if (b.kind === "bullet" || b.kind === "check") {
      if (!list) { list = el(doc, "ul"); nodes.push(list); }
      list.append(b.kind === "bullet"
        ? el(doc, "li", {}, inline())
        : el(doc, "li", { class: "c" + (b.checked ? " done" : "") }, b.checked ? "☑ " : "☐ ", el(doc, "span", {}, inline())));
      continue;
    }
    list = null;
    if (b.kind === "picture") nodes.push(el(doc, "img", { src: b.src, alt: "" }));
    else if (b.kind === "h1" || b.kind === "h2" || b.kind === "h3") nodes.push(el(doc, b.kind, {}, inline()));
    else nodes.push(el(doc, "p", {}, b.text ? inline() : " "));
  }
  return nodes;
}

const imagesReady = (root) => Promise.all([...root.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));

// ------------------------------------------------------------------------------------------
// Stampa
// ------------------------------------------------------------------------------------------
export async function printNote(snap) {
  document.getElementById("print-root")?.remove();
  const root = el(document, "div", { id: "print-root" }, renderInto(document, snap));
  document.body.append(root);
  await imagesReady(root);
  const done = () => { root.remove(); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
}

// ------------------------------------------------------------------------------------------
// Presentazione
// ------------------------------------------------------------------------------------------
/** Palco 16:9 scalato per riempire il contenitore; restituisce { stage, deck, pages(), show(i) }. */
function makeStage(doc, snap, host) {
  const deck = el(doc, "div", { class: "p-deck" }, renderInto(doc, snap));
  const stage = el(doc, "div", { class: "p-stage" }, deck, el(doc, "div", { class: "p-num" }));
  host.append(stage);
  const fit = () => {
    const r = host.getBoundingClientRect();
    const s = Math.min(r.width / W, r.height / H);
    stage.style.transform = `translate(${(r.width - W * s) / 2}px, ${(r.height - H * s) / 2}px) scale(${s})`;
  };
  fit();
  doc.defaultView.addEventListener("resize", fit);
  const pages = () => Math.max(1, Math.round((deck.scrollWidth + (PITCH - (W - 2 * M))) / PITCH));
  const show = (i) => {
    deck.style.transform = `translateX(${-i * PITCH}px)`;
    const n = pages();
    stage.querySelector(".p-num").textContent = n > 1 ? `${i + 1}/${n}` : "";
  };
  return { stage, deck, pages, show, ready: imagesReady(deck) };
}

/**
 * Apre la presentazione a schermo intero. `toast` per i messaggi. Restituisce una funzione di chiusura.
 */
export async function present(snap, toast) {
  let index = 0, second = null;
  const host = el(document, "div", { class: "p-host" });
  const bar = el(document, "div", { class: "p-bar" });
  const overlay = el(document, "div", { class: "p-overlay", tabindex: "0" }, host, bar);
  document.body.append(overlay);
  const main = makeStage(document, snap, host);
  await main.ready;

  const go = (d) => {
    index = Math.min(Math.max(0, index + d), main.pages() - 1);
    main.show(index); second?.stage.show(index);
    counter.textContent = `${index + 1} / ${main.pages()}`;
  };
  const counter = el(document, "span", { class: "p-count" });
  const close = () => {
    second?.win.close();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  const onKey = (e) => {
    if (["ArrowRight", "PageDown", " "].includes(e.key)) { e.preventDefault(); go(1); }
    else if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); go(-1); }
    else if (e.key === "Escape" && !document.fullscreenElement) close();
  };
  document.addEventListener("keydown", onKey);
  host.addEventListener("click", (e) => go(e.clientX > window.innerWidth / 2 ? 1 : -1));
  let x0 = null;
  host.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  host.addEventListener("touchend", (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1); x0 = null; });

  const fullscreen = async () => {
    try { await overlay.requestFullscreen(); }
    catch { toast("Schermo intero non consentito qui: apri Tombo in una scheda a sé (fuori dal pannello di Home Assistant)"); }
  };

  const openSecond = async () => {
    if (second && !second.win.closed) { second.win.focus(); return; }
    let feat = "popup,width=1280,height=720";
    if ("getScreenDetails" in window) {
      try {
        const sd = await window.getScreenDetails();
        const other = sd.screens.find((s) => s !== sd.currentScreen);
        if (other) feat = `popup,left=${other.availLeft},top=${other.availTop},width=${other.availWidth},height=${other.availHeight}`;
      } catch { /* permesso negato o non disponibile: finestra da trascinare a mano */ }
    }
    const win = window.open("", "tombo-present", feat);
    if (!win) { toast("Il browser ha bloccato la finestra: consenti i popup per Tombo"); return; }
    const d = win.document;
    d.title = snap.title;
    d.head.append(el(d, "link", { rel: "stylesheet", href: new URL("css/app.css", location.href).href }));
    const h2 = el(d, "div", { class: "p-host p-solo", title: "Doppio clic: schermo intero" });
    d.body.replaceChildren(h2);
    d.body.style.margin = "0"; d.body.style.background = "#000";
    await new Promise((r) => setTimeout(r, 150)); // foglio di stile
    const stage = makeStage(d, snap, h2);
    await stage.ready;
    stage.show(index);
    h2.addEventListener("dblclick", () => d.documentElement.requestFullscreen().catch(() => {}));
    d.addEventListener("keydown", onKey);
    second = { win, stage };
    win.addEventListener("pagehide", () => { second = null; secondBtn.textContent = "🖥 Secondo schermo"; });
    secondBtn.textContent = "🖥 Secondo schermo (attivo)";
    toast(other() ? "Nota sul secondo schermo: doppio clic per lo schermo intero" : "Trascina la finestra sullo schermo esterno e fai doppio clic");
  };
  const other = () => second?.win && second.win.screenLeft !== window.screenLeft;

  const secondBtn = el(document, "button", { onclick: openSecond }, "🖥 Secondo schermo");
  bar.append(
    el(document, "button", { onclick: close, title: "Chiudi (Esc)" }, "✕"),
    el(document, "span", { class: "p-name" }, snap.title),
    el(document, "button", { onclick: () => go(-1), title: "Precedente" }, "◀"),
    counter,
    el(document, "button", { onclick: () => go(1), title: "Successiva" }, "▶"),
    el(document, "button", { onclick: fullscreen }, "⛶ Schermo intero"),
    secondBtn,
    el(document, "button", { onclick: () => toast("Chromecast: menu di Chrome ⋮ › Trasmetti… › Trasmetti scheda, poi Schermo intero. " +
      "Miracast/AirPlay: duplica lo schermo del computer.") }, "📺 Trasmetti"),
  );
  go(0);
  overlay.focus();
  return close;
}
