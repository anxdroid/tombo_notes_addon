// Stato del vault in memoria (chiavi solo in RAM) e operazioni sulle note, compatibili con l'app Android.
import * as C from "./crypto.js";
import { Api } from "./api.js";

export const PRESENCE_TITLE = "__tombo_presence";
export const HISTORY_FILE = "__tombo_history.json";
export const LOCK_FIELD = "tombo.locked";
export const MAX_NOTES_ENC = 10000;

export const vault = {
  api: new Api(),
  email: null,
  kdf: null,
  protectedKey: null,
  userKey: null,
  privateKey: null,
  orgKeys: new Map(),
  orgs: [],
  folders: [],      // {id, path}
  collections: [],  // {id, organizationId, orgName, path, readOnly}
  notes: [],        // note decifrate (vedi decryptNote)
  presence: [],     // presenze degli altri dispositivi
  listeners: new Set(),
};

export const onChange = (fn) => { vault.listeners.add(fn); return () => vault.listeners.delete(fn); };
const emit = () => vault.listeners.forEach((fn) => fn());

export function lock() {
  vault.userKey = vault.privateKey = null;
  vault.orgKeys = new Map();
  vault.notes = []; vault.folders = []; vault.collections = []; vault.presence = [];
  vault.api.accessToken = vault.api.refreshToken = null;
  emit();
}

// ------------------------------------------------------------------------------------------
// Login / sblocco
// ------------------------------------------------------------------------------------------

/** Restituisce { twoFactor: [provider...] } se serve il secondo fattore, altrimenti completa il login. */
export async function login(email, password, twoFactor) {
  email = email.trim().toLowerCase();
  const kdf = await vault.api.prelogin(email);
  const masterKey = await C.deriveMasterKey(password, email, kdf);
  const hash = await C.hashMasterPassword(masterKey, password);
  let token;
  try {
    token = await vault.api.login(email, hash, twoFactor);
  } catch (e) {
    const providers = e.body?.TwoFactorProviders || e.body?.twoFactorProviders;
    if (providers?.length) return { twoFactor: providers.map(Number), email, hash };
    throw e;
  }
  const stretched = await C.stretchMasterKey(masterKey);
  vault.email = email; vault.kdf = kdf; vault.protectedKey = token.Key || token.key;
  vault.userKey = await C.decryptUserKey(vault.protectedKey, stretched, masterKey);
  const pk = token.PrivateKey || token.privateKey;
  vault.privateKey = pk ? await C.decryptBytes(pk, vault.userKey) : null;
  await sync();
  return { ok: true };
}

/** Verifica la master password senza rete (MAC della protected key): sblocco delle note bloccate. */
export async function verifyPassword(password) {
  try {
    const mk = await C.deriveMasterKey(password, vault.email, vault.kdf);
    await C.decryptUserKey(vault.protectedKey, await C.stretchMasterKey(mk), mk);
    return true;
  } catch { return false; }
}

// ------------------------------------------------------------------------------------------
// Sync e decifratura
// ------------------------------------------------------------------------------------------

export function keyFor(orgId) {
  if (!orgId) return vault.userKey;
  const k = vault.orgKeys.get(orgId);
  if (!k) throw new Error("Chiave organizzazione non disponibile");
  return k;
}

export async function sync() {
  const s = await vault.api.sync();
  if (s.profile.key) vault.protectedKey = s.profile.key;
  vault.orgKeys = new Map();
  vault.orgs = [];
  for (const o of s.profile.organizations || []) {
    if (!o.key || !vault.privateKey || o.enabled === false) continue;
    try {
      vault.orgKeys.set(o.id, C.symKey(await C.rsaDecrypt(o.key, vault.privateKey)));
      vault.orgs.push({ id: o.id, name: o.name, canManage: o.type === 0 || o.type === 1 });
    } catch { /* org non decifrabile: ignorata */ }
  }
  vault.folders = (await Promise.all((s.folders || []).map(async (f) => {
    const p = await C.decryptStringOrNull(f.name, vault.userKey);
    return p && { id: f.id, path: p.replace(/^\/+|\/+$/g, "") };
  }))).filter(Boolean).sort((a, b) => a.path.localeCompare(b.path));
  vault.collections = (await Promise.all((s.collections || []).map(async (c) => {
    const k = vault.orgKeys.get(c.organizationId);
    const p = k && await C.decryptStringOrNull(c.name, k);
    const org = vault.orgs.find((o) => o.id === c.organizationId);
    return p && { id: c.id, organizationId: c.organizationId, orgName: org?.name || "", path: p, readOnly: !!c.readOnly };
  }))).filter(Boolean).sort((a, b) => a.path.localeCompare(b.path));

  const decrypted = (await Promise.all((s.ciphers || []).filter((c) => c.type === 2).map(decryptNote))).filter(Boolean);
  vault.notes = decrypted.filter((n) => n.title !== PRESENCE_TITLE);
  const now = Date.now();
  vault.presence = decrypted.filter((n) => n.title === PRESENCE_TITLE && !n.deleted).map((n) => {
    try { return JSON.parse(n.content); } catch { return null; }
  }).filter((p) => p && now - p.ts < 45000);
  emit();
}

export async function decryptNote(c) {
  try {
    const owner = keyFor(c.organizationId);
    const key = await C.resolveCipherKey(c.key, owner);
    let locked = false;
    for (const f of c.fields || []) {
      if (await C.decryptStringOrNull(f.name, key) === LOCK_FIELD && await C.decryptStringOrNull(f.value, key) === "true") locked = true;
    }
    const attachments = (await Promise.all((c.attachments || []).map(async (a) => ({
      id: a.id, fileName: await C.decryptStringOrNull(a.fileName, key), key: a.key, size: Number(a.size || 0), url: a.url,
    })))).filter((a) => a.fileName);
    return {
      id: c.id, organizationId: c.organizationId || null, folderId: c.folderId || null,
      collectionIds: c.collectionIds || [], favorite: !!c.favorite, locked,
      title: (await C.decryptStringOrNull(c.name, key)) ?? "⚠ Impossibile decifrare",
      content: (await C.decryptStringOrNull(c.notes, key)) ?? "",
      created: c.creationDate || c.revisionDate, modified: c.revisionDate, deleted: c.deletedDate || null,
      editable: c.edit !== false, attachments, raw: c,
    };
  } catch { return null; }
}

// ------------------------------------------------------------------------------------------
// Scrittura
// ------------------------------------------------------------------------------------------

/**
 * Salva una nota (nuova o esistente). Le note nuove ricevono una item key, come nell'app.
 * draft: {id?, title, content, folderId, organizationId, collectionIds, favorite, locked}
 */
export async function saveNote(draft) {
  const existing = draft.id ? vault.notes.find((n) => n.id === draft.id) : null;
  const orgId = existing?.organizationId ?? draft.organizationId ?? null;
  const owner = keyFor(orgId);
  let itemKey, wrapped;
  if (existing) { wrapped = existing.raw.key || null; itemKey = await C.resolveCipherKey(wrapped, owner); }
  else { itemKey = C.generateKey(); wrapped = await C.wrapKey(itemKey, owner); }

  const title = draft.title.trim() || firstLine(draft.content) || "Nota senza titolo";
  const notes = draft.content ? await C.encryptString(draft.content, itemKey) : null;
  if (notes && notes.length > MAX_NOTES_ENC) throw new Error("Testo troppo lungo per Vaultwarden (limite 10.000 caratteri cifrati): dividi la nota");

  const otherFields = [];
  for (const f of existing?.raw.fields || []) {
    if (await C.decryptStringOrNull(f.name, itemKey) !== LOCK_FIELD) otherFields.push(f);
  }
  if (draft.locked) otherFields.push({ type: 2, name: await C.encryptString(LOCK_FIELD, itemKey), value: await C.encryptString("true", itemKey) });

  const req = {
    encryptedFor: vault.api.userId, type: 2, organizationId: orgId, folderId: draft.folderId || null,
    name: await C.encryptString(title, itemKey), notes, favorite: !!draft.favorite, reprompt: 0, key: wrapped,
    fields: otherFields.length ? otherFields : null, secureNote: { type: 0 },
    lastKnownRevisionDate: existing?.raw.revisionDate || null,
  };
  const saved = existing ? await vault.api.updateCipher(existing.id, req)
    : orgId ? await vault.api.createOrgCipher(req, draft.collectionIds || []) : await vault.api.createCipher(req);
  const note = await decryptNote(saved);
  upsertLocal(note);
  return note;
}

function firstLine(md) {
  return (md || "").split("\n").map((l) => l.replace(/^#+\s|^- \[[ xX]] |^[-*] /, "").replace(/\[\[[^\]]+]]/g, "").trim()).find(Boolean)?.slice(0, 60);
}

export function upsertLocal(note) {
  if (!note) return;
  const i = vault.notes.findIndex((n) => n.id === note.id);
  if (i >= 0) vault.notes[i] = note; else vault.notes.push(note);
  emit();
}

export async function refreshNote(id) {
  const c = await vault.api.getCipher(id);
  const n = await decryptNote(c);
  if (n?.title === PRESENCE_TITLE) return null;
  upsertLocal(n);
  return n;
}

export async function trash(id) { await vault.api.softDelete(id); await refreshNote(id); }
export async function restore(id) { const c = await vault.api.restore(id); upsertLocal(await decryptNote(c)); }
export async function deleteForever(id) {
  await vault.api.deleteForever(id);
  vault.notes = vault.notes.filter((n) => n.id !== id);
  emit();
}

export async function createFolder(path) {
  const f = await vault.api.createFolder(await C.encryptString(path, vault.userKey));
  vault.folders.push({ id: f.id, path });
  vault.folders.sort((a, b) => a.path.localeCompare(b.path));
  emit();
}

// ------------------------------------------------------------------------------------------
// Allegati (decifrati solo in memoria)
// ------------------------------------------------------------------------------------------

const attachmentCache = new Map(); // attId -> Uint8Array in chiaro

export async function readAttachment(note, fileName) {
  const att = note.attachments.find((a) => a.fileName === fileName);
  if (!att) return null;
  if (attachmentCache.has(att.id)) return attachmentCache.get(att.id);
  const itemKey = await C.resolveCipherKey(note.raw.key, keyFor(note.organizationId));
  const meta = await vault.api.getAttachment(note.id, att.id);
  const enc = await vault.api.download(meta.url);
  const attKey = meta.key ? C.symKey(await C.decryptBytes(meta.key, itemKey)) : itemKey;
  const plain = await C.decryptAttachment(enc, attKey);
  attachmentCache.set(att.id, plain);
  return plain;
}

/** Carica un allegato (sostituendo quello con lo stesso nome, come fa l'app per i disegni modificati). */
export async function putAttachment(note, fileName, bytes) {
  const itemKey = await C.resolveCipherKey(note.raw.key, keyFor(note.organizationId));
  const attKey = C.generateKey();
  const enc = await C.encryptAttachment(bytes, attKey);
  const encName = await C.encryptString(fileName, itemKey);
  const res = await vault.api.createAttachment(note.id, await C.wrapKey(attKey, itemKey), encName, enc.length);
  await vault.api.uploadAttachment(note.id, res.attachmentId, encName, enc);
  for (const old of note.attachments.filter((a) => a.fileName === fileName)) {
    try { await vault.api.deleteAttachment(note.id, old.id); } catch { /* già rimosso */ }
  }
  attachmentCache.set(res.attachmentId, bytes);
  return refreshNote(note.id);
}

export async function deleteAttachment(note, att) {
  await vault.api.deleteAttachment(note.id, att.id);
  return refreshNote(note.id);
}
