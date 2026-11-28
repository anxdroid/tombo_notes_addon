// Client HTTP verso Vaultwarden attraverso il proxy dell'add-on (percorso relativo "vw/", stesso origine).
import { b64urlDecodeJson } from "./crypto.js";

const BASE = "vw/";

function deviceId() {
  let id = null;
  try { id = localStorage.getItem("tombo.deviceId"); } catch { /* storage non disponibile */ }
  if (!id) {
    id = crypto.randomUUID();
    try { localStorage.setItem("tombo.deviceId", id); } catch { /* ignora */ }
  }
  return id;
}
export const DEVICE_ID = deviceId();

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || body?.error_description || body?.errorModel?.message || `Errore server (${status})`);
    this.status = status;
    this.body = body;
  }
}

export class Api {
  accessToken = null;
  refreshToken = null;
  userId = null;
  onTokens = null; // callback(refreshToken) quando cambia

  setTokens(t) {
    this.accessToken = t.access_token;
    if (t.refresh_token) this.refreshToken = t.refresh_token;
    this.userId = b64urlDecodeJson(t.access_token.split(".")[1]).sub;
    this.onTokens?.(this.refreshToken);
  }

  async request(method, path, { json, form, body, headers = {}, auth = true, raw = false, retry = true } = {}) {
    const h = { "Device-Type": "9", "Bitwarden-Client-Name": "web", "Bitwarden-Client-Version": "2025.1.0", ...headers };
    let payload = body;
    if (json !== undefined) { h["Content-Type"] = "application/json"; payload = JSON.stringify(json); }
    if (form) { h["Content-Type"] = "application/x-www-form-urlencoded"; payload = new URLSearchParams(form).toString(); }
    if (auth && this.accessToken) h.Authorization = "Bearer " + this.accessToken;
    const res = await fetch(BASE + path.replace(/^\//, ""), { method, headers: h, body: payload });
    if (res.status === 401 && auth && retry && this.refreshToken) {
      await this.refresh();
      return this.request(method, path, { json, form, body, headers, auth, raw, retry: false });
    }
    if (!res.ok) {
      let b = null;
      try { b = await res.json(); } catch { /* corpo non JSON */ }
      throw new ApiError(res.status, b);
    }
    if (raw) return new Uint8Array(await res.arrayBuffer());
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  prelogin(email) { return this.request("POST", "identity/accounts/prelogin", { json: { email }, auth: false }); }

  async login(email, passwordHash, twoFactor) {
    const form = {
      grant_type: "password", username: email, password: passwordHash, scope: "api offline_access",
      client_id: "web", deviceType: "9", deviceIdentifier: DEVICE_ID, deviceName: "Tombo Notes Web",
    };
    if (twoFactor) Object.assign(form, { twoFactorToken: twoFactor.code, twoFactorProvider: String(twoFactor.provider), twoFactorRemember: twoFactor.remember ? "1" : "0" });
    const emailB64 = btoa(email).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const t = await this.request("POST", "identity/connect/token", { form, auth: false, headers: { "Auth-Email": emailB64 } });
    this.setTokens(t);
    return t;
  }

  async refresh() {
    const t = await this.request("POST", "identity/connect/token", {
      form: { grant_type: "refresh_token", client_id: "web", refresh_token: this.refreshToken }, auth: false, retry: false,
    });
    this.setTokens(t);
  }

  sendEmailCode(email, masterPasswordHash) { return this.request("POST", "api/two-factor/send-email-login", { json: { email, masterPasswordHash } }); }
  sync() { return this.request("GET", "api/sync?excludeDomains=true"); }
  getCipher(id) { return this.request("GET", `api/ciphers/${id}`); }
  createCipher(c) { return this.request("POST", "api/ciphers", { json: c }); }
  createOrgCipher(c, collectionIds) { return this.request("POST", "api/ciphers/create", { json: { cipher: c, collectionIds } }); }
  updateCipher(id, c) { return this.request("PUT", `api/ciphers/${id}`, { json: c }); }
  softDelete(id) { return this.request("PUT", `api/ciphers/${id}/delete`); }
  restore(id) { return this.request("PUT", `api/ciphers/${id}/restore`); }
  deleteForever(id) { return this.request("DELETE", `api/ciphers/${id}`); }
  createFolder(name) { return this.request("POST", "api/folders", { json: { name } }); }

  getAttachment(cipherId, attId) { return this.request("GET", `api/ciphers/${cipherId}/attachment/${attId}`); }
  deleteAttachment(cipherId, attId) { return this.request("DELETE", `api/ciphers/${cipherId}/attachment/${attId}`); }
  createAttachment(cipherId, key, fileName, fileSize) {
    return this.request("POST", `api/ciphers/${cipherId}/attachment/v2`, { json: { key, fileName, fileSize, adminRequest: false } });
  }
  uploadAttachment(cipherId, attId, encFileName, bytes) {
    const fd = new FormData();
    fd.append("data", new Blob([bytes], { type: "application/octet-stream" }), encFileName);
    return this.request("POST", `api/ciphers/${cipherId}/attachment/${attId}`, { body: fd });
  }

  /** URL di download dell'allegato: il server lo costruisce sul proprio DOMAIN, lo riportiamo sul proxy. */
  downloadUrl(url) {
    const i = url.indexOf("/attachments/");
    return i >= 0 ? url.slice(i + 1) : url;
  }
  download(url) { return this.request("GET", this.downloadUrl(url), { raw: true, auth: false }); }
}
