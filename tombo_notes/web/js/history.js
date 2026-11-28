// Time machine: stesso allegato cifrato "__tombo_history.json" dell'app Android (versioni con
// data, utente, dispositivo, IP, motivo, contenuto e disegni deduplicati per sha256).
import * as C from "./crypto.js";
import { vault, readAttachment, putAttachment, HISTORY_FILE } from "./vault.js";
import { parse, inkFile, annotFile } from "./markdown.js";

const MAX_VERSIONS = 100;

export async function loadHistory(note) {
  try {
    const bytes = await readAttachment(note, HISTORY_FILE);
    return bytes ? JSON.parse(C.fromUtf8(bytes)) : { v: 1, entries: [], blobs: {} };
  } catch { return { v: 1, entries: [], blobs: {} }; }
}

async function sha256hex(b) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", b));
  return [...d].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function browserName() {
  const ua = navigator.userAgent;
  const b = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return `Tombo Web · ${b}${os ? " su " + os : ""}`;
}

/** Registra una versione se il contenuto è cambiato rispetto all'ultima (unione per id con lo storico corrente). */
export async function recordVersion(note, reason) {
  const file = await loadHistory(note);
  const blobs = { ...(file.blobs || {}) };
  const inks = {};
  const ids = parse(note.content).flatMap((b) => (b.kind === "ink" ? [[b.id, inkFile(b.id)]] : b.kind === "img" ? [[`annot-${b.id}`, annotFile(b.id)]] : []));
  for (const [inkId, name] of ids) {
    const bytes = await readAttachment(note, name).catch(() => null);
    if (!bytes) continue;
    const sha = await sha256hex(bytes);
    if (!blobs[sha]) blobs[sha] = C.b64e(bytes);
    inks[inkId] = sha;
  }
  const entries = file.entries || [];
  const last = [...entries].sort((a, b) => a.timestamp.localeCompare(b.timestamp)).at(-1);
  if (last && last.title === note.title && last.content === note.content && JSON.stringify(last.inks || {}) === JSON.stringify(inks)) return false;
  entries.push({
    id: crypto.randomUUID(), timestamp: new Date().toISOString(), userId: vault.api.userId, userEmail: vault.email,
    device: browserName(), appVersion: "web-0.1.0", ips: [], reason, title: note.title, content: note.content, inks,
  });
  const kept = entries.sort((a, b) => a.timestamp.localeCompare(b.timestamp)).slice(-MAX_VERSIONS);
  const used = new Set(kept.flatMap((e) => Object.values(e.inks || {})));
  const out = { v: 1, entries: kept, blobs: Object.fromEntries(Object.entries(blobs).filter(([k]) => used.has(k))) };
  await putAttachment(note, HISTORY_FILE, C.utf8(JSON.stringify(out)));
  return true;
}

/** Disegni della versione da ripristinare (inkId → byte .tink). */
export function versionInks(file, version) {
  return Object.entries(version.inks || {}).map(([inkId, sha]) => [inkId, file.blobs?.[sha] ? C.b64d(file.blobs[sha]) : null]).filter(([, b]) => b);
}
