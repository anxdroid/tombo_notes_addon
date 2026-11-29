// Tombo Notes Web: interfaccia (vanilla JS). Stessi formati e comportamenti dell'app Android.
import { vault, onChange, login, sync, lock, saveNote, trash, restore, deleteForever, createFolder,
  readAttachment, putAttachment, refreshNote, verifyPassword, HISTORY_FILE } from "./vault.js";
import * as MD from "./markdown.js";
import { decodeTink, renderTink, markerAt } from "./tink.js";
import { mapView, formatCoords, osmLink } from "./map.js";
import { connectPush } from "./push.js";
import { loadHistory, recordVersion, versionInks } from "./history.js";
import { snapshot, printNote, present } from "./present.js";

// ------------------------------------------------------------------------------------------
// Helper DOM
// ------------------------------------------------------------------------------------------
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
const $app = document.getElementById("app");
const fmtDate = (iso) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
};
function toast(msg) {
  const t = h("div", { class: "toast" }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 3500);
}
function modal(title, body, actions = []) {
  const bg = h("div", { class: "modal-bg", onclick: (e) => e.target === bg && bg.remove() },
    h("div", { class: "modal" }, h("h3", {}, title), body, h("div", { class: "actions" }, ...actions)));
  document.body.append(bg);
  return () => bg.remove();
}
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignora */ } };

// ------------------------------------------------------------------------------------------
// Stato UI
// ------------------------------------------------------------------------------------------
const ui = {
  filter: { type: "all" },
  query: "",
  sort: lsGet("tombo.sort") || "modified",
  view: lsGet("tombo.view") || "grid",
  sidebarOpen: false,
  pushLive: false,
  editor: null,               // stato dell'editor aperto
  unlockedNotes: new Set(),   // note "bloccate" sbloccate in questa sessione
  stopPush: null,
};

// ------------------------------------------------------------------------------------------
// Login
// ------------------------------------------------------------------------------------------
function renderLogin(error = "") {
  const email = h("input", { type: "email", autocomplete: "username", value: lsGet("tombo.email") || "", required: true });
  const pw = h("input", { type: "password", autocomplete: "current-password", required: true });
  const btn = h("button", { class: "btn block", type: "submit" }, "Accedi");
  const err = h("div", { class: "error" }, error);
  const form = h("form", { class: "login", onsubmit: async (e) => {
    e.preventDefault();
    btn.disabled = true; btn.textContent = "Accesso in corso…"; err.textContent = "";
    try {
      const r = await login(email.value, pw.value);
      lsSet("tombo.email", email.value.trim().toLowerCase());
      if (r.twoFactor) return renderTwoFactor(email.value, pw.value, r);
      afterLogin();
    } catch (ex) {
      err.textContent = ex.message || String(ex);
      btn.disabled = false; btn.textContent = "Accedi";
    }
  } },
    h("img", { src: "icon.png", alt: "" }), h("h1", {}, "Tombo Notes"),
    h("p", { class: "muted" }, "Note cifrate end-to-end sul tuo Vaultwarden"),
    h("label", { class: "field" }, "Email", email),
    h("label", { class: "field" }, "Master password", pw),
    err, btn,
    h("p", { class: "muted", style: "font-size:12px;margin-top:16px" }, "La crittografia avviene in questo browser: il server e l'add-on vedono solo dati cifrati."));
  $app.replaceChildren(h("div", { class: "center" }, form));
  (email.value ? pw : email).focus();
}

function renderTwoFactor(email, password, info) {
  const providers = info.twoFactor.filter((p) => p === 0 || p === 1);
  let provider = providers[0] ?? -1;
  const code = h("input", { inputmode: "numeric", autocomplete: "one-time-code" });
  const remember = h("input", { type: "checkbox" });
  const err = h("div", { class: "error" });
  const sel = h("select", { onchange: () => { provider = Number(sel.value); } },
    ...providers.map((p) => h("option", { value: p }, p === 0 ? "App Authenticator" : "Email")));
  const sendMail = h("button", { class: "btn ghost", type: "button", onclick: async () => {
    try { await vault.api.sendEmailCode(info.email, info.hash); toast("Codice inviato via email"); } catch (e) { err.textContent = e.message; }
  } }, "Invia codice via email");
  const form = h("form", { class: "login", onsubmit: async (e) => {
    e.preventDefault();
    try {
      await login(email, password, { code: code.value.replace(/\s/g, ""), provider, remember: remember.checked });
      afterLogin();
    } catch (ex) { err.textContent = ex.message; }
  } }, h("h1", {}, "Verifica in due passaggi"),
    providers.length ? [h("label", { class: "field" }, "Metodo", sel), h("label", { class: "field" }, "Codice", code),
      h("label", {}, remember, " Ricorda questo browser"), providers.includes(1) ? sendMail : null]
      : h("p", {}, "Il tuo account usa un metodo 2FA non supportato da Tombo Web (WebAuthn/YubiKey)."),
    err, h("button", { class: "btn block", type: "submit" }, "Verifica"),
    h("button", { class: "btn ghost block", type: "button", onclick: () => renderLogin() }, "Annulla"));
  $app.replaceChildren(h("div", { class: "center" }, form));
  code.focus();
}

function afterLogin() {
  ui.stopPush?.();
  ui.stopPush = connectPush(() => vault.api.accessToken, onPushEvent, (live) => { ui.pushLive = live; renderTopbarStatus(); });
  resetIdle();
  renderMain();
}

// Blocco automatico dopo 15 minuti di inattività: le chiavi vengono cancellate dalla memoria.
let idleTimer = null;
function resetIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (vault.userKey) doLock("Sessione bloccata per inattività"); }, 15 * 60 * 1000);
}
["pointerdown", "keydown"].forEach((ev) => addEventListener(ev, () => vault.userKey && resetIdle(), { passive: true }));
function doLock(msg) {
  ui.stopPush?.(); ui.stopPush = null;
  ui.editor = null; ui.unlockedNotes.clear();
  lock();
  renderLogin(msg || "");
}

// ------------------------------------------------------------------------------------------
// Tempo reale
// ------------------------------------------------------------------------------------------
async function onPushEvent(ev) {
  try {
    if (ev.type === "sync") return await sync();
    if (ev.type === "deleted") return await sync();
    const n = await refreshNote(ev.id);
    const ed = ui.editor;
    if (n && ed && ed.note.id === n.id) applyRemoteToEditor(n);
  } catch { /* evento ignorato */ }
}

function applyRemoteToEditor(n) {
  const ed = ui.editor;
  if (ed.mode === "edit" && ed.dirty) {
    const r = MD.merge3(ed.base, editorContent(), n.content);
    setEditorContent(r.text); ed.base = n.content; ed.note = n;
    renderEditorBody();
    toast(r.conflicts ? `Modifiche contemporanee unite (${r.conflicts} conflitti: righe duplicate da controllare)` : "Nota aggiornata da un altro dispositivo");
    scheduleSave();
  } else {
    ed.note = n; ed.base = n.content;
    if (ed.mode === "edit") setEditorContent(n.content);
    ed.titleInput.value = n.title;
    renderEditorBody();
    toast("Nota aggiornata da un altro dispositivo");
  }
}

// ------------------------------------------------------------------------------------------
// Schermata principale
// ------------------------------------------------------------------------------------------
let mainEls = null;
onChange(() => { if (mainEls && vault.userKey) { renderSidebar(); renderNotes(); } });

function renderMain() {
  const sidebar = h("nav", { class: "sidebar" });
  const notes = h("main", { class: "notes" });
  const status = h("span", { class: "status-dot", title: "Tempo reale" });
  const title = h("div", { class: "title" });
  const search = h("input", { class: "search", type: "search", placeholder: "Cerca nelle note", value: ui.query,
    oninput: () => { ui.query = search.value; renderNotes(); } });
  const topbar = h("header", { class: "topbar" },
    h("button", { class: "icon-btn menu-btn", title: "Menu", onclick: () => { ui.sidebarOpen = !ui.sidebarOpen; sidebar.classList.toggle("open", ui.sidebarOpen); } }, "☰"),
    title, search,
    h("button", { class: "icon-btn", title: "Vista griglia/elenco", onclick: () => { ui.view = ui.view === "grid" ? "list" : "grid"; lsSet("tombo.view", ui.view); renderNotes(); } }, "▦"),
    h("select", { class: "search", style: "flex:0 0 auto", title: "Ordina", onchange: (e) => { ui.sort = e.target.value; lsSet("tombo.sort", ui.sort); renderNotes(); } },
      ...[["modified", "Data modifica"], ["created", "Data creazione"], ["title", "Titolo"]].map(([v, l]) => h("option", { value: v, selected: ui.sort === v }, l))),
    h("button", { class: "icon-btn", title: "Sincronizza", onclick: async () => { try { await sync(); toast("Sincronizzato"); } catch (e) { toast(e.message); } } }, "⟳"),
    status);
  const fab = h("button", { class: "fab", title: "Nuova nota", onclick: () => openEditor(null) }, "+");
  mainEls = { sidebar, notes, status, title };
  $app.replaceChildren(h("div", { class: "layout" }, sidebar, h("div", { class: "content" }, topbar, notes)), fab);
  renderSidebar(); renderNotes(); renderTopbarStatus();
}

function renderTopbarStatus() {
  if (!mainEls) return;
  mainEls.status.classList.toggle("live", ui.pushLive);
  mainEls.status.title = ui.pushLive ? "Aggiornamenti in tempo reale attivi" : "Tempo reale non connesso";
}

const live = () => vault.notes.filter((n) => !n.deleted);
function filterTitle(f) {
  return { all: "Tutte le note", fav: "Preferiti", locked: "Note bloccate", shared: "Condivise", unfiled: "Senza cartella", trash: "Cestino" }[f.type]
    || (f.path ? f.path.split("/").at(-1) : "");
}

function buildTree(items, pathOf) {
  const root = { children: new Map() };
  for (const it of items) {
    const parts = pathOf(it).split("/").map((s) => s.trim()).filter(Boolean);
    let node = root;
    parts.forEach((p, i) => {
      if (!node.children.has(p)) node.children.set(p, { seg: p, path: parts.slice(0, i + 1).join("/"), children: new Map(), item: null });
      node = node.children.get(p);
    });
    node.item = it;
  }
  return root;
}

function renderSidebar() {
  const f = ui.filter;
  const item = (label, icon, filter, count) => h("button", {
    class: "nav-item" + (JSON.stringify(f) === JSON.stringify(filter) ? " active" : ""),
    onclick: () => { ui.filter = filter; ui.sidebarOpen = false; mainEls.sidebar.classList.remove("open"); renderSidebar(); renderNotes(); },
  }, icon, " ", label, count != null ? h("span", { class: "count" }, count) : null);
  const L = live();
  const tree = (node, depth, mk) => [...node.children.values()].map((c) => [
    h("div", { style: `padding-left:${depth * 14}px` }, mk(c)), tree(c, depth + 1, mk)]).flat(Infinity);
  const folderTree = buildTree(vault.folders, (x) => x.path);
  $app.querySelector(".sidebar") && mainEls.sidebar.replaceChildren(
    h("h2", {}, h("img", { src: "icon.png", alt: "" }), "Tombo Notes"),
    h("div", { class: "email muted" }, vault.email),
    item("Tutte le note", "📝", { type: "all" }, L.length),
    item("Preferiti", "★", { type: "fav" }, L.filter((n) => n.favorite).length),
    item("Note bloccate", "🔒", { type: "locked" }, L.filter((n) => n.locked).length),
    item("Condivise", "👥", { type: "shared" }, L.filter((n) => n.organizationId).length),
    h("div", { class: "nav-section" }, "Cartelle", h("button", { class: "icon-btn", title: "Nuova cartella", onclick: newFolder }, "＋")),
    item("Senza cartella", "📂", { type: "unfiled" }, L.filter((n) => !n.folderId && !n.organizationId).length),
    ...tree(folderTree, 0, (c) => item(c.seg, "📁", { type: "folder", path: c.path })),
    ...vault.orgs.flatMap((o) => [
      h("div", { class: "nav-section" }, "🏢 " + o.name),
      ...tree(buildTree(vault.collections.filter((c) => c.organizationId === o.id), (c) => c.path), 0,
        (c) => item(c.seg, "🗂", { type: "collection", orgId: o.id, path: c.path, id: c.item?.id })),
    ]),
    h("div", { class: "nav-section" }, ""),
    item("Cestino", "🗑", { type: "trash" }, vault.notes.filter((n) => n.deleted).length),
    h("button", { class: "nav-item", onclick: () => doLock() }, "⎋ Esci"));
  mainEls.title.textContent = filterTitle(f);
}

async function newFolder() {
  const input = h("input", { placeholder: "Nome (usa / per le sottocartelle)", style: "width:100%;padding:10px;border-radius:10px;border:1px solid var(--border)" });
  const close = modal("Nuova cartella", input, [
    h("button", { class: "btn ghost", onclick: () => close() }, "Annulla"),
    h("button", { class: "btn", onclick: async () => {
      const p = input.value.split("/").map((s) => s.trim()).filter(Boolean).join("/");
      if (!p) return;
      try { await createFolder(p); close(); } catch (e) { toast(e.message); }
    } }, "Crea")]);
  input.focus();
}

function visibleNotes() {
  const f = ui.filter;
  const folderIds = (path) => new Set(vault.folders.filter((x) => x.path === path || x.path.startsWith(path + "/")).map((x) => x.id));
  let list = vault.notes.filter((n) => {
    if (f.type === "trash") return !!n.deleted;
    if (n.deleted) return false;
    switch (f.type) {
      case "fav": return n.favorite;
      case "locked": return n.locked;
      case "shared": return !!n.organizationId;
      case "unfiled": return !n.folderId && !n.organizationId;
      case "folder": return folderIds(f.path).has(n.folderId);
      case "collection": {
        const ids = new Set(vault.collections.filter((c) => c.organizationId === f.orgId && (c.path === f.path || c.path.startsWith(f.path + "/"))).map((c) => c.id));
        return n.collectionIds.some((id) => ids.has(id));
      }
      default: return true;
    }
  });
  const norm = (s) => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
  const terms = norm(ui.query).split(/\s+/).filter(Boolean);
  if (terms.length) list = list.filter((n) => {
    const hay = norm(n.title + " " + (n.locked && !ui.unlockedNotes.has(n.id) ? "" : n.content));
    return terms.every((t) => hay.includes(t));
  });
  const by = { modified: (a, b) => b.modified.localeCompare(a.modified), created: (a, b) => b.created.localeCompare(a.created), title: (a, b) => a.title.localeCompare(b.title) };
  return list.sort(by[ui.sort]);
}

function renderNotes() {
  if (!mainEls) return;
  mainEls.title.textContent = filterTitle(ui.filter);
  const list = visibleNotes();
  if (!list.length) {
    mainEls.notes.replaceChildren(h("div", { class: "empty muted" }, ui.query ? "Nessun risultato" : ui.filter.type === "trash" ? "Il cestino è vuoto" : "Nessuna nota"));
    return;
  }
  const wrap = h("div", { class: ui.view });
  for (const n of list) {
    const hidden = n.locked && !ui.unlockedNotes.has(n.id);
    const firstInk = !hidden && MD.parse(n.content).find((b) => b.kind === "ink");
    const thumb = firstInk && ui.view === "grid" ? h("canvas") : null;
    const icons = [n.favorite && "★", n.locked && "🔒", n.organizationId && "👥", n.content.includes("[[ink:") && "✎", n.content.includes("[[audio:") && "🎤"].filter(Boolean).join(" ");
    wrap.append(h("article", { class: "card", onclick: () => openEditor(n.id) },
      thumb,
      h("h3", {}, n.title),
      h("div", { class: "preview" }, hidden ? "Nota bloccata" : MD.preview(n.content)),
      h("div", { class: "meta" }, fmtDate(n.modified), h("span", { class: "icons" }, icons))));
    if (thumb) queueMicrotask(() => drawInkInto(thumb, n, firstInk.id, { maxHeightRatio: 1.0 }));
  }
  mainEls.notes.replaceChildren(wrap);
}

async function drawInkInto(canvas, note, inkId, opts = {}) {
  try {
    const bytes = await readAttachment(note, MD.inkFile(inkId));
    if (!bytes || !canvas.isConnected) return;
    const doc = await decodeTink(bytes);
    const { top, scale } = renderTink(canvas, doc, opts);
    // Icone audio/posizione: al clic parte l'audio o si apre la mappa in una finestra.
    if (doc.images.some((im) => im.kind)) {
      const hit = (e) => {
        const r = canvas.getBoundingClientRect();
        return markerAt(doc, (e.clientX - r.left) / scale, (e.clientY - r.top) / scale + top);
      };
      canvas.addEventListener("mousemove", (e) => { canvas.style.cursor = hit(e) ? "pointer" : ""; });
      canvas.addEventListener("click", (e) => { const m = hit(e); if (m) { e.stopPropagation(); openMarker(m); } });
    }
  } catch { canvas.remove(); }
}

/** Azione di un'icona del foglio: audio → finestra con il lettore, posizione → mappa grande. */
function openMarker(m) {
  if (m.kind === 2) return showPlace(m.lat, m.lon, m.label);
  const url = URL.createObjectURL(new Blob([m.audio], { type: sniffAudio(m.audio) }));
  const audio = h("audio", { controls: true, autoplay: true, src: url, style: "width:100%" });
  const close = modal("Nota audio", audio, [h("button", { class: "btn", onclick: () => close() }, "Chiudi")]);
  audio.addEventListener("ended", () => URL.revokeObjectURL(url));
}

/** Finestra con la mappa grande (trascinamento, rotella/pulsanti per lo zoom) e il puntatore. */
function showPlace(lat, lon, label) {
  const link = h("a", { href: osmLink(lat, lon), target: "_blank", rel: "noopener noreferrer" }, "Apri su OpenStreetMap");
  const body = h("div", {}, mapView(lat, lon, { interactive: true, height: Math.round(window.innerHeight * 0.55) }),
    h("div", { class: "muted", style: "margin-top:6px" }, formatCoords(lat, lon), " · ", link));
  const close = modal(label || "Posizione", body, [h("button", { class: "btn", onclick: () => close() }, "Chiudi")]);
}

/** Posizione nel testo: mappa in anteprima col puntatore, clic = mappa grande. */
function placeBlock(b) {
  const map = mapView(b.lat, b.lon, { height: 180 });
  const box = h("div", { class: "media place", style: "cursor:pointer" }, map,
    h("div", { class: "place-cap" }, h("strong", {}, b.label || "Posizione"), " ", h("span", { class: "muted" }, formatCoords(b.lat, b.lon))));
  box.addEventListener("click", () => showPlace(b.lat, b.lon, b.label));
  return box;
}

/** Aggiunge la posizione corrente (GPS del browser); se non disponibile chiede le coordinate a mano. */
function insertPlace() {
  const put = async (lat, lon) => {
    try {
      await ensureSaved();
      insertLine(MD.geoMarkup(lat, lon));
      await saveNow();
      renderBlocks();
      toast("Posizione inserita");
    } catch (e) { toast(e.message || "Impossibile inserire la posizione"); }
  };
  const manual = (why) => {
    const input = h("input", { placeholder: "45.4642, 9.1900", style: "width:100%;padding:10px;border-radius:10px;border:1px solid var(--border)" });
    const close = modal("Posizione", h("div", {}, h("p", { class: "muted" }, why), input), [
      h("button", { class: "btn ghost", onclick: () => close() }, "Annulla"),
      h("button", { class: "btn", onclick: () => {
        const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(input.value);
        if (!m || Math.abs(+m[1]) > 90 || Math.abs(+m[2]) > 180) return toast("Scrivi latitudine e longitudine, es. 45.4642, 9.19");
        close(); put(+m[1], +m[2]);
      } }, "Aggiungi"),
    ]);
  };
  if (!navigator.geolocation) return manual("Il browser non fornisce la posizione: scrivi le coordinate.");
  navigator.geolocation.getCurrentPosition(
    (p) => put(p.coords.latitude, p.coords.longitude),
    () => manual("Posizione non disponibile (permesso negato o frame senza accesso al GPS): scrivi le coordinate."),
    { enableHighAccuracy: true, timeout: 12000 });
}

// ------------------------------------------------------------------------------------------
// Editor
// ------------------------------------------------------------------------------------------
function openEditor(id) {
  const note = id ? vault.notes.find((n) => n.id === id) : null;
  const f = ui.filter;
  const draftNote = note || {
    id: null, title: "", content: "", favorite: false, locked: false, attachments: [], editable: true,
    folderId: f.type === "folder" ? vault.folders.find((x) => x.path === f.path)?.id || null : null,
    organizationId: f.type === "collection" ? f.orgId : null,
    collectionIds: f.type === "collection" && f.id ? [f.id] : [], modified: new Date().toISOString(),
  };
  ui.editor = { note: draftNote, mode: note ? "read" : "edit", dirty: false, base: draftNote.content, blobUrls: [], editedSession: false };
  renderEditor();
}

function closeEditor() {
  const ed = ui.editor;
  if (!ed) return;
  const finish = async () => {
    if (ed.dirty) await saveNow();
    ed.blobUrls.forEach(URL.revokeObjectURL);
    if (ed.editedSession && ed.note.id) recordVersion(ed.note, "save").catch(() => {});
  };
  finish();
  ui.editor = null;
  document.querySelector(".editor")?.remove();
}

function renderEditor() {
  const ed = ui.editor;
  const n = ed.note;
  document.querySelector(".editor")?.remove();
  const gated = n.locked && n.id && !ui.unlockedNotes.has(n.id);
  ed.titleInput = h("input", { class: "title-input", placeholder: "Titolo", value: n.title, disabled: !n.editable || !!n.deleted,
    oninput: () => markDirty() });
  ed.body = h("div", { class: "editor-inner" });
  const presence = h("div", { class: "presence" }, ...vault.presence.filter((p) => p.noteId === n.id).map((p) =>
    h("div", { class: "avatar", title: `${p.name} · ${p.device}`, style: `background:${colorFor(p.userId || p.name)}` },
      (p.name || "?").slice(0, 2).toUpperCase())));
  const menuBtn = h("button", { class: "icon-btn", title: "Altro", onclick: () => toggleMenu() }, "⋮");
  const bar = h("div", { class: "editor-bar" },
    h("button", { class: "icon-btn", title: "Indietro", onclick: closeEditor }, "←"),
    h("div", { class: "spacer" }), presence,
    n.deleted ? [
      h("button", { class: "btn ghost", onclick: async () => { await restore(n.id); toast("Nota ripristinata"); closeEditor(); } }, "Ripristina"),
      h("button", { class: "btn danger", onclick: async () => { await deleteForever(n.id); toast("Eliminata definitivamente"); closeEditor(); } }, "Elimina"),
    ] : gated ? null : [
      h("button", { class: "icon-btn" + (n.favorite ? " on" : ""), title: "Preferito", onclick: () => { n.favorite = !n.favorite; markDirty(true); renderEditor(); } }, n.favorite ? "★" : "☆"),
      h("button", { class: "icon-btn" + (n.locked ? " on" : ""), title: "Blocca nota", onclick: () => { n.locked = !n.locked; if (n.id) ui.unlockedNotes.add(n.id); markDirty(true); renderEditor(); toast(n.locked ? "Nota bloccata: servirà la master password per aprirla" : "Blocco rimosso"); } }, n.locked ? "🔒" : "🔓"),
      n.editable ? h("button", { class: "btn ghost", onclick: () => { ed.mode = ed.mode === "read" ? "edit" : "read"; if (ed.mode === "read" && ed.dirty) saveNow(); renderEditorBody(); } },
        ed.mode === "read" ? "Modifica" : "Fine") : h("span", { class: "muted" }, "Sola lettura"),
      menuBtn,
    ]);
  ed.menuHost = h("div");
  const root = h("div", { class: "editor" }, bar, ed.menuHost, h("div", { class: "editor-body" }, ed.body));
  document.body.append(root);
  if (gated) return renderGate();
  renderEditorBody();
}

function colorFor(s) {
  const p = ["#E53935", "#1E88E5", "#43A047", "#8E24AA", "#FB8C00", "#00897B", "#D81B60", "#3949AB"];
  let x = 0; for (const c of s || "") x = (x * 31 + c.charCodeAt(0)) | 0;
  return p[Math.abs(x) % p.length];
}

function renderGate() {
  const ed = ui.editor;
  const pw = h("input", { type: "password", autocomplete: "current-password", placeholder: "Master password", style: "padding:12px;border-radius:12px;border:1px solid var(--border);width:min(320px,100%)" });
  const err = h("div", { class: "error" });
  ed.body.replaceChildren(h("div", { class: "gate" }, h("div", { class: "big" }, "🔒"), h("h2", {}, ed.note.title), h("p", { class: "muted" }, "Nota bloccata"),
    h("form", { onsubmit: async (e) => {
      e.preventDefault();
      if (await verifyPassword(pw.value)) { ui.unlockedNotes.add(ed.note.id); renderEditor(); } else err.textContent = "Master password errata";
    } }, pw, " ", h("button", { class: "btn" }, "Sblocca"), err)));
  pw.focus();
}

function metaLine() {
  const n = ui.editor.note;
  const folder = vault.folders.find((f) => f.id === n.folderId)?.path;
  return [n.id ? fmtDate(n.modified) : "Nuova nota", folder, n.organizationId && "Condivisa", n.locked && "Bloccata"].filter(Boolean).join(" · ");
}

function renderEditorBody() {
  const ed = ui.editor;
  if (!ed) return;
  const n = ed.note;
  const children = [ed.titleInput, h("div", { class: "meta-line" }, metaLine())];
  if (ed.mode === "edit") {
    if (!ed.blocks) setEditorContent(n.content);
    ed.blocksEl = h("div", { class: "doc blocks" });
    children.push(toolbar(), ed.blocksEl);
    renderBlocks();
  } else {
    ed.blocks = null;
    const doc = h("div", { class: "doc" });
    children.push(doc);
    renderDoc(doc, n.content, true);
  }
  const files = n.attachments.filter((a) => !isReserved(a.fileName));
  if (files.length) children.push(h("div", { class: "attachments" }, h("strong", {}, "Allegati"), h("div", {},
    ...files.map((a) => h("button", { class: "chip", onclick: () => downloadAttachment(n, a) }, "📎 ", a.fileName)))));
  ed.body.replaceChildren(...children);
}

const isReserved = (name) => /\.tink$|^img-|^audio-/.test(name) || name === HISTORY_FILE;

async function downloadAttachment(n, a) {
  try {
    const bytes = await readAttachment(n, a.fileName);
    const url = URL.createObjectURL(new Blob([bytes]));
    h("a", { href: url, download: a.fileName }).click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) { toast(e.message); }
}

/** Rendering dei blocchi della nota (lettura e anteprima). In lettura le checklist sono cliccabili. */
function renderDoc(container, markdown, interactive = false) {
  const ed = ui.editor;
  const n = ed.note;
  const blocks = MD.parse(markdown);
  container.replaceChildren(...blocks.map((b, i) => {
    switch (b.kind) {
      case "h1": case "h2": case "h3": return h(b.kind, {}, MD.inline(b.text));
      case "bullet": return h("div", { class: "bullet" }, h("span", {}, MD.inline(b.text)));
      case "check": {
        const cb = h("input", { type: "checkbox", checked: b.checked, disabled: !interactive || !n.editable,
          onchange: () => { blocks[i] = { ...b, checked: cb.checked }; n.content = MD.serialize(blocks); markDirty(true); renderEditorBody(); } });
        return h("label", { class: "check" + (b.checked ? " done" : "") }, cb, h("span", {}, MD.inline(b.text)));
      }
      case "ink": {
        const c = h("canvas");
        const box = h("div", { class: "media" }, c);
        if (n.id) queueMicrotask(() => drawInkInto(c, n, b.id));
        return box;
      }
      case "img": return imageBlock(n, b.id);
      case "audio": return audioBlock(n, b.id);
      case "geo": return placeBlock(b);
      default: return h("p", {}, MD.inline(b.text));
    }
  }));
}

function imageBlock(n, imgId) {
  const box = h("div", { class: "media placeholder" }, "Caricamento immagine…");
  (async () => {
    try {
      const bytes = await readAttachment(n, MD.imgFile(imgId));
      if (!bytes) { box.textContent = "Immagine non disponibile"; return; }
      const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
      ui.editor?.blobUrls.push(url);
      const img = h("img", { src: url, alt: "" });
      box.className = "media"; box.replaceChildren(img);
      // Scrittura a penna sopra la foto (annot-<id>.tink), stessa scala della foto.
      const annot = await readAttachment(n, MD.annotFile(imgId)).catch(() => null);
      if (annot) {
        await img.decode().catch(() => {});
        const c = h("canvas", { class: "overlay" });
        box.append(c);
        const doc = await decodeTink(annot);
        // Stessa scala orizzontale e verticale dell'app (larghezza foto / 1000), senza stiramento.
        renderTink(c, doc, { crop: false, logicalHeight: doc.width * img.naturalHeight / img.naturalWidth });
      }
    } catch { box.textContent = "Immagine non disponibile"; }
  })();
  return box;
}

function audioBlock(n, audioId) {
  const box = h("div", { class: "media audio-box" }, h("span", { class: "muted" }, "🎤 Caricamento audio…"));
  (async () => {
    try {
      const bytes = await readAttachment(n, MD.audioFile(audioId));
      if (!bytes) { box.textContent = "Audio non disponibile"; return; }
      const url = URL.createObjectURL(new Blob([bytes], { type: sniffAudio(bytes) }));
      ui.editor?.blobUrls.push(url);
      box.replaceChildren(h("audio", { controls: true, src: url, preload: "metadata" }));
    } catch { box.textContent = "Audio non disponibile"; }
  })();
  return box;
}
const sniffAudio = (b) => (b[0] === 0x1a && b[1] === 0x45 ? "audio/webm" : "audio/mp4");

// ------------------------------------------------------------------------------------------
// Modifica: toolbar, salvataggio, media
// ------------------------------------------------------------------------------------------
function toolbar() {
  const kindOp = (fn) => () => {
    const ed = ui.editor; const i = ed.focusIdx ?? ed.blocks.length - 1; const b = ed.blocks[i];
    if (!b || !("text" in b)) return;
    ed.blocks[i] = { ...b, kind: fn(b.kind), checked: false };
    markDirty(); renderBlocks(i);
  };
  const wrap = (m) => () => {
    const ed = ui.editor; const i = ed.focusIdx; const ta = ed.blocksEl?.querySelector(`[data-i="${i}"] textarea`);
    if (!ta) return;
    const [s0, e0] = [ta.selectionStart, ta.selectionEnd];
    const sel = ta.value.slice(s0, e0);
    const unwrap = sel.length > 2 * m.length && sel.startsWith(m) && sel.endsWith(m);
    ta.setRangeText(unwrap ? sel.slice(m.length, -m.length) : m + sel + m, s0, e0, "select");
    if (!sel) ta.setSelectionRange(s0 + m.length, s0 + m.length);
    ta.focus(); ta.dispatchEvent(new Event("input"));
  };
  const recBtn = h("button", { title: "Registra nota audio", onclick: () => toggleRecording(recBtn) }, "🎤");
  const keep = (e) => e.preventDefault(); // i pulsanti non rubano il focus alla riga
  const bar = h("div", { class: "toolbar" },
    h("button", { title: "Titolo (H1 → H2 → H3 → testo)", onclick: kindOp((k) => ({ h1: "h2", h2: "h3", h3: "p" }[k] || "h1")) }, "H"),
    h("button", { title: "Grassetto", onclick: wrap("**") }, "B"),
    h("button", { title: "Corsivo", onclick: wrap("*"), style: "font-style:italic" }, "I"),
    h("button", { title: "Barrato", onclick: wrap("~~"), style: "text-decoration:line-through" }, "S"),
    h("button", { title: "Elenco puntato", onclick: kindOp((k) => (k === "bullet" ? "p" : "bullet")) }, "•"),
    h("button", { title: "Checklist", onclick: kindOp((k) => (k === "check" ? "p" : "check")) }, "☑"),
    h("button", { title: "Inserisci immagine", onclick: () => pickFile("image/*", insertImage) }, "🖼"),
    recBtn,
    h("button", { title: "Aggiungi posizione (mappa)", onclick: insertPlace }, "📍"),
    h("button", { title: "Allega file", onclick: () => pickFile("*/*", attachFile) }, "📎"));
  bar.querySelectorAll("button").forEach((b) => b.addEventListener("mousedown", keep));
  return bar;
}

// ------------------------------------------------------------------------------------------
// Editor a blocchi (come l'app): niente Markdown visibile, i media restano media
// ------------------------------------------------------------------------------------------
let keySeq = 1;
const withKey = (b) => ({ ...b, key: keySeq++ });
const isText = (b) => b && "text" in b;

function editorContent() {
  const ed = ui.editor;
  return ed?.blocks ? MD.serialize(ed.blocks) : ed?.note.content ?? "";
}

/** Imposta il contenuto riusando le chiavi dei blocchi invariati (il focus non salta). */
function setEditorContent(text) {
  const ed = ui.editor;
  const pool = [...(ed.blocks || [])];
  const fresh = MD.parse(text);
  ed.blocks = (fresh.length ? fresh : [{ kind: "p", text: "" }]).map((nb) => {
    const i = pool.findIndex((ob) => MD.serializeBlock(ob) === MD.serializeBlock(nb));
    return i >= 0 ? pool.splice(i, 1)[0] : withKey(nb);
  });
}

function autosize(ta) { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; }

function renderBlocks(focusIdx, caret) {
  const ed = ui.editor;
  if (!ed?.blocksEl) return;
  if (!ed.blocks.length) ed.blocks.push(withKey({ kind: "p", text: "" }));
  ed.blocksEl.replaceChildren(...ed.blocks.map((b, i) => blockRow(b, i)));
  ed.blocksEl.querySelectorAll("textarea").forEach(autosize);
  const fi = focusIdx ?? ed.focusIdx;
  if (fi != null) {
    const ta = ed.blocksEl.querySelector(`[data-i="${fi}"] textarea`);
    if (ta) { ta.focus(); const c = caret ?? ta.value.length; ta.setSelectionRange(c, c); }
  }
}

function blockRow(b, i) {
  const ed = ui.editor;
  const n = ed.note;
  if (!isText(b)) {
    const media = b.kind === "img" ? imageBlock(n, b.id) : b.kind === "audio" ? audioBlock(n, b.id) : b.kind === "geo" ? placeBlock(b) : inkBlock(n, b.id);
    const move = (d) => () => {
      const j = i + d; if (j < 0 || j >= ed.blocks.length) return;
      [ed.blocks[i], ed.blocks[j]] = [ed.blocks[j], ed.blocks[i]]; markDirty(); renderBlocks();
    };
    return h("div", { class: "row media-row", "data-i": i }, media,
      h("div", { class: "media-actions" },
        h("button", { title: "Sposta su", onclick: move(-1) }, "↑"),
        h("button", { title: "Sposta giù", onclick: move(1) }, "↓"),
        h("button", { title: "Elimina", onclick: () => { ed.blocks.splice(i, 1); markDirty(); renderBlocks(Math.max(0, i - 1)); } }, "🗑")));
  }
  const ta = h("textarea", { class: `bt bt-${b.kind}`, rows: 1, value: b.text, spellcheck: "true",
    placeholder: i === 0 && ed.blocks.length === 1 ? "Scrivi qui…" : "",
    onfocus: () => { ed.focusIdx = i; },
    oninput: () => {
      if (ta.value.includes("\n")) { // incolla di più righe: ogni riga diventa un blocco
        const lines = ta.value.split("\n");
        b.text = lines[0];
        ed.blocks.splice(i + 1, 0, ...lines.slice(1).map((l) => withKey(MD.parseLine(l))));
        markDirty(); return renderBlocks(i + lines.length - 1);
      }
      b.text = ta.value; autosize(ta); markDirty();
    },
    onkeydown: (e) => onBlockKey(e, i, ta) });
  const prefix = b.kind === "check"
    ? h("input", { type: "checkbox", checked: b.checked, onchange: (e) => { b.checked = e.target.checked; markDirty(); renderBlocks(i); } })
    : b.kind === "bullet" ? h("span", { class: "dot" }, "•") : null;
  return h("div", { class: `row row-${b.kind}${b.kind === "check" && b.checked ? " done" : ""}`, "data-i": i }, prefix, ta);
}

function inkBlock(n, id) {
  const c = h("canvas");
  if (n.id) queueMicrotask(() => drawInkInto(c, n, id));
  return h("div", { class: "media" }, c);
}

/** Invio: nuova riga (continua elenco/checklist; su voce vuota esce dall'elenco). */
function splitAt(i, pos, fullText) {
  const ed = ui.editor; const b = ed.blocks[i];
  const before = fullText.slice(0, pos), after = fullText.slice(pos);
  if ((b.kind === "bullet" || b.kind === "check") && !before && !after) {
    ed.blocks[i] = { ...b, kind: "p", checked: false }; markDirty(); return renderBlocks(i, 0);
  }
  b.text = before;
  const kind = b.kind === "bullet" || b.kind === "check" ? b.kind : "p";
  ed.blocks.splice(i + 1, 0, withKey({ kind, text: after, checked: false }));
  markDirty(); renderBlocks(i + 1, 0);
}

function onBlockKey(e, i, ta) {
  const ed = ui.editor; const b = ed.blocks[i];
  const atStart = ta.selectionStart === 0 && ta.selectionEnd === 0;
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault(); splitAt(i, ta.selectionStart, ta.value);
  } else if (e.key === "Backspace" && atStart) {
    if (b.kind !== "p") { e.preventDefault(); ed.blocks[i] = { ...b, kind: "p", checked: false }; markDirty(); return renderBlocks(i, 0); }
    const prev = ed.blocks[i - 1];
    if (isText(prev)) {
      e.preventDefault(); const caret = prev.text.length;
      prev.text += b.text; ed.blocks.splice(i, 1); markDirty(); renderBlocks(i - 1, caret);
    } else if (prev && !b.text) { e.preventDefault(); ed.blocks.splice(i, 1); markDirty(); renderBlocks(Math.max(0, i - 2)); }
  } else if (e.key === "ArrowUp" && !ta.value.slice(0, ta.selectionStart).includes("\n") && ta.selectionStart === 0) {
    const j = findText(i, -1); if (j != null) { e.preventDefault(); renderFocus(j); }
  } else if (e.key === "ArrowDown" && ta.selectionStart === ta.value.length) {
    const j = findText(i, 1); if (j != null) { e.preventDefault(); renderFocus(j, 0); }
  }
}
function findText(i, d) { const bl = ui.editor.blocks; for (let j = i + d; j >= 0 && j < bl.length; j += d) if (isText(bl[j])) return j; return null; }
function renderFocus(j, caret) {
  const ta = ui.editor.blocksEl.querySelector(`[data-i="${j}"] textarea`);
  if (ta) { ta.focus(); const c = caret ?? ta.value.length; ta.setSelectionRange(c, c); }
}

function markDirty(saveSoon = false) {
  const ed = ui.editor;
  if (!ed) return;
  ed.dirty = true;
  if (!ed.editedSession && ed.note.id) { recordVersion(ed.note, "before-edit").catch(() => {}); }
  ed.editedSession = true;
  scheduleSave(saveSoon ? 300 : 1500);
}

let saveTimer = null;
function scheduleSave(ms = 1500) { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, ms); }

async function saveNow() {
  const ed = ui.editor;
  if (!ed || !ed.dirty) return ed?.note;
  const n = ed.note;
  const content = editorContent();
  const draft = { id: n.id, title: ed.titleInput.value, content, folderId: n.folderId, organizationId: n.organizationId,
    collectionIds: n.collectionIds, favorite: n.favorite, locked: n.locked };
  if (!n.id && !draft.title.trim() && !content.trim()) return null;
  try {
    ed.dirty = false;
    const saved = await saveNote(draft);
    if (n.locked && saved) ui.unlockedNotes.add(saved.id);
    if (ui.editor === ed) { ed.note = saved; ed.base = saved.content; }
    return saved;
  } catch (e) {
    if (e.status === 400 && /out of date/i.test(e.message) && n.id) {
      // Conflitto: merge a tre vie con la versione del server e nuovo salvataggio.
      const server = await refreshNote(n.id);
      const r = MD.merge3(ed.base, content, server.content);
      ed.note = server; ed.base = server.content;
      if (ed.blocks) { setEditorContent(r.text); renderEditorBody(); } else server.content = r.text;
      ed.dirty = true; toast("Unite le modifiche fatte altrove"); return saveNow();
    }
    ed.dirty = true;
    toast(e.message || "Errore di salvataggio");
    return null;
  }
}

/** Le operazioni sugli allegati richiedono una nota già salvata sul server. */
async function ensureSaved() {
  const ed = ui.editor;
  if (!ed.note.id) { ed.dirty = true; if (!ed.titleInput.value.trim() && !editorContent().trim()) ed.titleInput.value = "Nota"; }
  return ed.dirty || !ed.note.id ? saveNow() : ed.note;
}

/** Inserisce un blocco (es. [[img:..]]) sotto la riga corrente, più una riga vuota per continuare. */
function insertLine(line) {
  const ed = ui.editor;
  if (!ed.blocks) setEditorContent(ed.note.content);
  const at = Math.min((ed.focusIdx ?? ed.blocks.length - 1) + 1, ed.blocks.length);
  const cur = ed.blocks[at - 1];
  const replaceEmpty = cur && cur.kind === "p" && !cur.text;
  const nb = withKey(MD.parseLine(line));
  if (replaceEmpty) ed.blocks.splice(at - 1, 1, nb); else ed.blocks.splice(at, 0, nb);
  const idx = ed.blocks.indexOf(nb);
  if (!ed.blocks[idx + 1] || ed.blocks[idx + 1].kind !== "p") ed.blocks.splice(idx + 1, 0, withKey({ kind: "p", text: "" }));
  ed.focusIdx = idx + 1;
  markDirty();
}

function pickFile(accept, cb) {
  const input = h("input", { type: "file", accept, onchange: () => input.files[0] && cb(input.files[0]) });
  input.click();
}

async function insertImage(file) {
  try {
    const bytes = await compressImage(file);
    const note = await ensureSaved();
    const id = crypto.randomUUID();
    insertLine(`[[img:${id}]]`);
    await saveNow();
    ui.editor.note = await putAttachment(ui.editor.note || note, MD.imgFile(id), bytes);
    renderBlocks();
    toast("Immagine inserita");
  } catch (e) { toast(e.message || "Impossibile inserire l'immagine"); }
}

/** Ridimensiona a max 2048 px e comprime in JPEG 85, come l'app. */
async function compressImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const f = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.round(bmp.width * f), Math.round(bmp.height * f));
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return new Uint8Array(await blob.arrayBuffer());
}

async function attachFile(file) {
  if (file.size > 100 * 1024 * 1024) return toast("File troppo grande (max 100 MB)");
  try {
    await ensureSaved();
    ui.editor.note = await putAttachment(ui.editor.note, file.name, new Uint8Array(await file.arrayBuffer()));
    renderEditorBody(); toast("Allegato caricato: " + file.name);
  } catch (e) { toast(e.message); }
}

let recorder = null;
async function toggleRecording(btn) {
  if (recorder) { recorder.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // L'app riproduce AAC/MP4; dove il browser non lo supporta si usa WebM/Opus (riprodotto anche da Android).
    const mime = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((m) => MediaRecorder.isTypeSupported(m));
    const chunks = [];
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 48000 } : {});
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const started = Date.now();
    const tick = setInterval(() => { const s = Math.floor((Date.now() - started) / 1000); btn.textContent = `⏹ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }, 500);
    btn.classList.add("rec");
    recorder.onstop = async () => {
      clearInterval(tick); btn.classList.remove("rec"); btn.textContent = "🎤";
      stream.getTracks().forEach((t) => t.stop());
      recorder = null;
      const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
      if (!bytes.length) return;
      try {
        await ensureSaved();
        const id = crypto.randomUUID();
        insertLine(`[[audio:${id}]]`);
        await saveNow();
        ui.editor.note = await putAttachment(ui.editor.note, MD.audioFile(id), bytes);
        renderBlocks();
        toast("Nota audio inserita");
      } catch (e) { toast(e.message); }
    };
    recorder.start();
  } catch (e) { recorder = null; toast("Microfono non disponibile: " + e.message); }
}

// ------------------------------------------------------------------------------------------
// Menu nota: cartella, time machine, cestino
// ------------------------------------------------------------------------------------------
function toggleMenu() {
  const ed = ui.editor;
  if (ed.menuHost.firstChild) { ed.menuHost.replaceChildren(); return; }
  const n = ed.note;
  const folderSel = h("select", { onchange: () => { n.folderId = folderSel.value || null; markDirty(true); ed.menuHost.replaceChildren(); renderEditorBody(); } },
    h("option", { value: "" }, "Nessuna cartella"), ...vault.folders.map((f) => h("option", { value: f.id, selected: f.id === n.folderId }, f.path)));
  ed.menuHost.replaceChildren(h("div", { class: "menu" },
    h("label", {}, "📁", folderSel),
    h("button", { onclick: async () => { ed.menuHost.replaceChildren(); const note = (await ensureSaved()) || n; toast("Preparazione…"); present(await snapshot(note, readAttachment), toast); } }, "📺 Presenta e trasmetti"),
    h("button", { onclick: async () => { ed.menuHost.replaceChildren(); const note = (await ensureSaved()) || n; toast("Preparazione della stampa…"); printNote(await snapshot(note, readAttachment)); } }, "🖨 Stampa o salva PDF"),
    n.id && h("button", { onclick: () => { ed.menuHost.replaceChildren(); openTimeMachine(); } }, "🕘 Time machine (versioni)"),
    n.id && h("button", { onclick: async () => { ed.menuHost.replaceChildren(); await saveNow(); await trash(n.id); toast("Spostata nel cestino"); closeEditor(); } }, "🗑 Sposta nel cestino")));
}

async function openTimeMachine() {
  const ed = ui.editor;
  const list = h("div", {}, h("p", { class: "muted" }, "Caricamento…"));
  const close = modal("Time machine", list, [h("button", { class: "btn ghost", onclick: () => close() }, "Chiudi")]);
  await saveNow();
  const file = await loadHistory(ed.note);
  const reasons = { save: "Fine modifica", "before-edit": "Prima della modifica", "before-restore": "Prima del ripristino", merge: "Unione modifiche" };
  if (!file.entries?.length) { list.replaceChildren(h("p", { class: "muted" }, "Nessuna versione salvata finora.")); return; }
  const showVersion = (v) => {
    const doc = h("div", { class: "doc" });
    list.replaceChildren(
      h("button", { class: "btn ghost", onclick: () => openListView() }, "← Versioni"),
      h("h3", {}, v.title), h("p", { class: "muted" }, `${new Date(v.timestamp).toLocaleString()} · ${v.userEmail || ""} · ${v.device} · IP ${(v.ips || []).join(", ") || "?"}`),
      h("button", { class: "btn", onclick: async () => {
        try {
          await recordVersion(ed.note, "before-restore");
          for (const [inkId, bytes] of versionInks(file, v)) ed.note = await putAttachment(ed.note, `${inkId}.tink`, bytes);
          ed.titleInput.value = v.title; ed.note.content = v.content;
          if (ed.blocks) setEditorContent(v.content);
          ed.dirty = true; await saveNow(); ed.editedSession = true;
          close(); renderEditorBody(); toast("Versione ripristinata");
        } catch (e) { toast(e.message); }
      } }, "Ripristina questa versione"), h("hr"), doc);
    doc.textContent = v.content; doc.style.whiteSpace = "pre-wrap"; doc.style.fontFamily = "ui-monospace, monospace"; doc.style.fontSize = "13px";
  };
  const openListView = () => list.replaceChildren(...[...file.entries].reverse().map((v) =>
    h("div", { class: "version", onclick: () => showVersion(v) },
      h("div", { class: "when" }, new Date(v.timestamp).toLocaleString(), " · ", reasons[v.reason] || v.reason),
      h("small", {}, `${v.userEmail || v.userId || "?"} · ${v.device} · IP ${(v.ips || []).join(", ") || "?"}`),
      h("small", {}, `${v.title} — ${MD.preview(v.content, 100).replace(/\n/g, " ")}`))));
  openListView();
}

// ------------------------------------------------------------------------------------------
// Avvio
// ------------------------------------------------------------------------------------------
addEventListener("beforeunload", (e) => { if (ui.editor?.dirty) { saveNow(); e.preventDefault(); } });
addEventListener("keydown", (e) => { if (e.key === "Escape" && ui.editor && !document.querySelector(".modal-bg")) closeEditor(); });
renderLogin();
