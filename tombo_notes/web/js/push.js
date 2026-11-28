// Notifiche in tempo reale da Vaultwarden (/notifications/hub, SignalR su WebSocket con MessagePack),
// come NotificationsClient dell'app: modifiche fatte da altri dispositivi arrivano subito.
import { DEVICE_ID } from "./api.js";

function decodeMsgPack(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 0;
  const td = new TextDecoder();
  const str = (n) => { const s = td.decode(b.subarray(o, o + n)); o += n; return s; };
  const bin = (n) => { const v = b.slice(o, o + n); o += n; return v; };
  const arr = (n) => Array.from({ length: n }, () => read());
  const map = (n) => { const m = {}; for (let i = 0; i < n; i++) { const k = read(); m[k] = read(); } return m; };
  function read() {
    const t = b[o++];
    if (t <= 0x7f) return t;
    if (t >= 0xe0) return t - 0x100;
    if (t >= 0x80 && t <= 0x8f) return map(t & 0x0f);
    if (t >= 0x90 && t <= 0x9f) return arr(t & 0x0f);
    if (t >= 0xa0 && t <= 0xbf) return str(t & 0x1f);
    switch (t) {
      case 0xc0: return null; case 0xc2: return false; case 0xc3: return true;
      case 0xc4: return bin(b[o++]); case 0xc5: { const n = dv.getUint16(o); o += 2; return bin(n); }
      case 0xc6: { const n = dv.getUint32(o); o += 4; return bin(n); }
      case 0xc7: { const n = b[o]; o += 2; return bin(n); }
      case 0xc8: { const n = dv.getUint16(o); o += 3; return bin(n); }
      case 0xc9: { const n = dv.getUint32(o); o += 5; return bin(n); }
      case 0xca: { const v = dv.getFloat32(o); o += 4; return v; }
      case 0xcb: { const v = dv.getFloat64(o); o += 8; return v; }
      case 0xcc: return b[o++];
      case 0xcd: { const v = dv.getUint16(o); o += 2; return v; }
      case 0xce: { const v = dv.getUint32(o); o += 4; return v; }
      case 0xcf: { const v = Number(dv.getBigUint64(o)); o += 8; return v; }
      case 0xd0: { const v = dv.getInt8(o); o += 1; return v; }
      case 0xd1: { const v = dv.getInt16(o); o += 2; return v; }
      case 0xd2: { const v = dv.getInt32(o); o += 4; return v; }
      case 0xd3: { const v = Number(dv.getBigInt64(o)); o += 8; return v; }
      case 0xd4: o += 1; return bin(1); case 0xd5: o += 1; return bin(2); case 0xd6: o += 1; return bin(4);
      case 0xd7: o += 1; return bin(8); case 0xd8: o += 1; return bin(16);
      case 0xd9: return str(b[o++]); case 0xda: { const n = dv.getUint16(o); o += 2; return str(n); }
      case 0xdb: { const n = dv.getUint32(o); o += 4; return str(n); }
      case 0xdc: { const n = dv.getUint16(o); o += 2; return arr(n); }
      case 0xdd: { const n = dv.getUint32(o); o += 4; return arr(n); }
      case 0xde: { const n = dv.getUint16(o); o += 2; return map(n); }
      case 0xdf: { const n = dv.getUint32(o); o += 4; return map(n); }
      default: throw new Error("MessagePack 0x" + t.toString(16));
    }
  }
  return read();
}

function splitFrames(b) {
  const out = [];
  let o = 0;
  while (o < b.length) {
    let len = 0, shift = 0, x;
    do { x = b[o++]; len |= (x & 0x7f) << shift; shift += 7; } while (x & 0x80);
    if (o + len > b.length) break;
    out.push(b.subarray(o, o + len)); o += len;
  }
  return out;
}

/**
 * Avvia il canale push. onEvent riceve {type:"changed"|"deleted"|"sync", id}.
 * Restituisce una funzione per chiuderlo. Riconnessione automatica con backoff.
 */
export function connectPush(getToken, onEvent, onStatus = () => {}) {
  let ws = null, closed = false, backoff = 2000, ping = null;
  const open = () => {
    if (closed) return;
    const url = new URL("vw/notifications/hub", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("access_token", getToken());
    ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      ws.send('{"protocol":"messagepack","version":1}\u001e');
      backoff = 2000; onStatus(true);
      ping = setInterval(() => ws?.readyState === 1 && ws.send(new Uint8Array([0x02, 0x91, 0x06])), 15000);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") return;
      const data = new Uint8Array(ev.data);
      if (data[0] === 0x7b && data.at(-1) === 0x1e) return; // ack dell'handshake "{}\x1e" in frame binario
      for (const frame of splitFrames(data)) {
        try {
          const msg = decodeMsgPack(frame);
          if (!Array.isArray(msg) || msg[0] !== 1 || msg[3] !== "ReceiveMessage") continue;
          const u = msg[4]?.[0];
          if (!u || u.ContextId === DEVICE_ID) continue;
          const id = u.Payload?.Id;
          if (u.Type === 0 || u.Type === 1) onEvent({ type: "changed", id });
          else if (u.Type === 2 || u.Type === 9) onEvent({ type: "deleted", id });
          else if (u.Type >= 3 && u.Type <= 8) onEvent({ type: "sync" });
        } catch { /* messaggio ignorato */ }
      }
    };
    ws.onclose = () => {
      clearInterval(ping); onStatus(false);
      if (!closed) setTimeout(open, backoff);
      backoff = Math.min(backoff * 2, 60000);
    };
  };
  open();
  return () => { closed = true; clearInterval(ping); ws?.close(); };
}
