// Crittografia Bitwarden/Vaultwarden nel browser (WebCrypto), compatibile con l'app Android Tombo Notes.
// Gerarchia: password+email --KDF--> Master Key --HKDF-Expand--> Stretched Key --> User Key (64 B)
//            --> chiave privata RSA --> chiavi organizzazione --> (item key) --> campi e allegati.

const te = new TextEncoder();
const td = new TextDecoder();
const subtle = crypto.subtle;

export const utf8 = (s) => te.encode(s);
export const fromUtf8 = (b) => td.decode(b);

export function b64e(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64d(str) {
  const s = atob(str);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
export function b64urlDecodeJson(part) {
  const p = part.replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(fromUtf8(b64d(p + "===".slice((p.length + 3) % 4))));
}
export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
const concat = (...arrs) => {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
};
function equalCT(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// ------------------------------------------------------------------------------------------
// KDF
// ------------------------------------------------------------------------------------------

export async function pbkdf2(passBytes, saltBytes, iterations, len = 32) {
  const k = await subtle.importKey("raw", passBytes, "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations }, k, len * 8));
}

async function sha256(b) { return new Uint8Array(await subtle.digest("SHA-256", b)); }

/** kdf: {kdf:0|1, kdfIterations, kdfMemory (MiB), kdfParallelism} come restituito dal prelogin. */
export async function deriveMasterKey(password, email, kdf) {
  const salt = utf8(email.trim().toLowerCase());
  const pw = utf8(password);
  if (kdf.kdf === 0) return pbkdf2(pw, salt, kdf.kdfIterations, 32);
  if (kdf.kdf === 1) {
    if (!window.hashwasm?.argon2id) throw new Error("Argon2 non disponibile");
    return window.hashwasm.argon2id({
      password: pw, salt: await sha256(salt), parallelism: kdf.kdfParallelism,
      iterations: kdf.kdfIterations, memorySize: kdf.kdfMemory * 1024, hashLength: 32, outputType: "binary",
    });
  }
  throw new Error("KDF non supportato: " + kdf.kdf);
}

/** Hash della master password per /identity/connect/token (1 iterazione) o verifica locale (2). */
export async function hashMasterPassword(masterKey, password, iterations = 1) {
  return b64e(await pbkdf2(masterKey, utf8(password), iterations, 32));
}

export async function hmac(key, ...parts) {
  const k = await subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", k, concat(...parts)));
}

/** HKDF-Expand (RFC 5869) con PRK = master key, come Bitwarden (nessun Extract). */
export async function hkdfExpand(prk, info, len) {
  const out = new Uint8Array(len);
  let prev = new Uint8Array(0);
  for (let i = 1, o = 0; o < len; i++) {
    prev = await hmac(prk, prev, utf8(info), new Uint8Array([i]));
    out.set(prev.subarray(0, Math.min(prev.length, len - o)), o);
    o += prev.length;
  }
  return out;
}

export async function stretchMasterKey(masterKey) {
  return { enc: await hkdfExpand(masterKey, "enc", 32), mac: await hkdfExpand(masterKey, "mac", 32) };
}

/** Chiave simmetrica da 64 byte (enc 32 + mac 32) o 32 byte (legacy, senza MAC). */
export function symKey(bytes) {
  if (bytes.length === 64) return { enc: bytes.slice(0, 32), mac: bytes.slice(32) };
  if (bytes.length === 32) return { enc: bytes.slice(0, 32), mac: null };
  throw new Error("Lunghezza chiave non valida: " + bytes.length);
}
export const keyBytes = (k) => (k.mac ? concat(k.enc, k.mac) : k.enc);
export const generateKey = () => symKey(randomBytes(64));

// ------------------------------------------------------------------------------------------
// EncString
// ------------------------------------------------------------------------------------------

export function parseEncString(s) {
  let type, body;
  const dot = s.indexOf(".");
  if (dot > 0 && dot <= 2) { type = parseInt(s.slice(0, dot), 10); body = s.slice(dot + 1); }
  else { body = s; type = s.split("|").length === 3 ? 2 : 0; }
  const p = body.split("|");
  switch (type) {
    case 0: return { type, iv: b64d(p[0]), data: b64d(p[1]) };
    case 2: return { type, iv: b64d(p[0]), data: b64d(p[1]), mac: b64d(p[2]) };
    case 3: case 4: case 5: case 6: return { type, data: b64d(p[0]) };
    default: throw new Error("EncString non supportata: tipo " + type);
  }
}

async function aesCbc(mode, key, iv, data) {
  const k = await subtle.importKey("raw", key, "AES-CBC", false, [mode]);
  const fn = mode === "encrypt" ? subtle.encrypt : subtle.decrypt;
  return new Uint8Array(await fn.call(subtle, { name: "AES-CBC", iv }, k, data));
}

export async function decryptBytes(encStr, key) {
  const e = typeof encStr === "string" ? parseEncString(encStr) : encStr;
  if (e.type === 2) {
    if (!key.mac) throw new Error("Chiave senza MAC");
    const mac = await hmac(key.mac, e.iv, e.data);
    if (!equalCT(mac, e.mac)) throw new Error("MAC non valido");
    return aesCbc("decrypt", key.enc, e.iv, e.data);
  }
  if (e.type === 0) {
    if (key.mac) throw new Error("EncString non autenticata rifiutata");
    return aesCbc("decrypt", key.enc, e.iv, e.data);
  }
  throw new Error("Usa la decifratura RSA per il tipo " + e.type);
}

export async function encryptBytes(data, key) {
  const iv = randomBytes(16);
  const ct = await aesCbc("encrypt", key.enc, iv, data);
  const mac = await hmac(key.mac, iv, ct);
  return `2.${b64e(iv)}|${b64e(ct)}|${b64e(mac)}`;
}

export const decryptString = async (s, key) => fromUtf8(await decryptBytes(s, key));
export const encryptString = (s, key) => encryptBytes(utf8(s), key);
export async function decryptStringOrNull(s, key) {
  if (!s) return null;
  try { return await decryptString(s, key); } catch { return null; }
}

/** RSA-OAEP: tipo 4/6 = SHA-1 (chiavi org dei client ufficiali), 3/5 = SHA-256. */
export async function rsaDecrypt(encStr, pkcs8) {
  const e = parseEncString(encStr);
  const hash = e.type === 3 || e.type === 5 ? "SHA-256" : "SHA-1";
  const k = await subtle.importKey("pkcs8", pkcs8, { name: "RSA-OAEP", hash }, false, ["decrypt"]);
  return new Uint8Array(await subtle.decrypt({ name: "RSA-OAEP" }, k, e.data));
}

/** User Key dalla Protected Symmetric Key (account standard: EncString tipo 2 con la stretched key). */
export async function decryptUserKey(protectedKey, stretched, masterKey) {
  const e = parseEncString(protectedKey);
  const raw = e.type === 0 ? await decryptBytes(e, { enc: masterKey, mac: null }) : await decryptBytes(e, stretched);
  return symKey(raw);
}

/** Chiave effettiva del cipher: item key (cipher.key) se presente, altrimenti quella dell'owner. */
export async function resolveCipherKey(cipherKey, ownerKey) {
  return cipherKey ? symKey(await decryptBytes(cipherKey, ownerKey)) : ownerKey;
}

export async function wrapKey(k, wrapping) { return encryptBytes(keyBytes(k), wrapping); }

// ------------------------------------------------------------------------------------------
// Allegati: EncArrayBuffer [0x02][IV 16][MAC 32][ciphertext]
// ------------------------------------------------------------------------------------------

export async function decryptAttachment(buf, key) {
  const b = new Uint8Array(buf);
  if (b[0] !== 2) throw new Error("Formato allegato non supportato");
  return decryptBytes({ type: 2, iv: b.slice(1, 17), mac: b.slice(17, 49), data: b.slice(49) }, key);
}

export async function encryptAttachment(data, key) {
  const iv = randomBytes(16);
  const ct = await aesCbc("encrypt", key.enc, iv, data);
  const mac = await hmac(key.mac, iv, ct);
  return concat(new Uint8Array([2]), iv, mac, ct);
}
