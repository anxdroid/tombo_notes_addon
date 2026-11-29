// Lettura e rendering dei disegni .tink dell'app (vedi docs/TOMBO_FORMAT.md nel repository dell'app).
// Contenitore big-endian; i tratti sono StrokeInputBatch di Jetpack Ink: gzip + protobuf con "run numerici".

async function gunzip(bytes) {
  const ds = new DecompressionStream("gzip");
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Parser protobuf minimale.
function readVarint(b, pos) {
  let r = 0, shift = 0, x;
  do { x = b[pos.i++]; r += (x & 0x7f) * 2 ** shift; shift += 7; } while (x & 0x80);
  return r;
}
function protoFields(b) {
  const pos = { i: 0 }, out = [];
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  while (pos.i < b.length) {
    const key = readVarint(b, pos), f = Math.floor(key / 8), w = key & 7;
    if (w === 0) out.push([f, readVarint(b, pos)]);
    else if (w === 5) { out.push([f, dv.getFloat32(pos.i, true)]); pos.i += 4; }
    else if (w === 1) { out.push([f, dv.getFloat64(pos.i, true)]); pos.i += 8; }
    else if (w === 2) { const l = readVarint(b, pos); out.push([f, b.subarray(pos.i, pos.i + l)]); pos.i += l; }
    else throw new Error("protobuf: wire type " + w);
  }
  return out;
}

/** Run numerico: 1 = delta sint32 (zigzag, packed), 2 = scale, 3 = offset → valori assoluti. */
function numericRun(b) {
  let deltas = new Uint8Array(0), scale = 1, offset = 0;
  for (const [f, v] of protoFields(b)) {
    if (f === 1) deltas = v; else if (f === 2) scale = v; else if (f === 3) offset = v;
  }
  const out = [], pos = { i: 0 };
  let acc = 0;
  while (pos.i < deltas.length) {
    const z = readVarint(deltas, pos);
    acc += z % 2 ? -(z + 1) / 2 : z / 2;
    out.push(offset + scale * acc);
  }
  return out;
}

async function decodeInputs(blob) {
  const fields = protoFields(await gunzip(blob));
  const get = (n) => { const f = fields.find(([k]) => k === n); return f && f[1] instanceof Uint8Array ? numericRun(f[1]) : null; };
  const x = get(1) || [], y = get(2) || [];
  const p = get(4);
  return x.map((xi, i) => ({ x: xi, y: y[i], p: p ? p[i] : 1 }));
}

/** Decodifica un .tink (v1, v2 o v3 con icone audio/posizione) → {width, height, strokes:[{kind,color,size,dx,dy,points}], images:[...]} */
export async function decodeTink(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (String.fromCharCode(...b.subarray(0, 4)) !== "TINK") throw new Error("Non è un file .tink");
  let o = 4;
  const version = b[o++];
  const width = dv.getFloat32(o); o += 4;
  const height = dv.getFloat32(o); o += 4;
  const count = dv.getInt32(o); o += 4;
  const strokes = [];
  for (let s = 0; s < count; s++) {
    const kind = b[o++];
    if (kind === 255) { const l = dv.getInt32(o); o += 4 + l; } // famiglia custom: rendering come penna
    const color = dv.getUint32(o); o += 4;
    const size = dv.getFloat32(o); o += 4;
    o += 4; // epsilon
    const dx = dv.getFloat32(o); o += 4;
    const dy = dv.getFloat32(o); o += 4;
    const len = dv.getInt32(o); o += 4;
    const blob = b.subarray(o, o + len); o += len;
    strokes.push({ kind, color, size, dx, dy, points: await decodeInputs(blob) });
  }
  const images = [];
  if (version >= 2 && o < b.length) {
    const n = dv.getInt32(o); o += 4;
    for (let i = 0; i < n; i++) {
      const idLen = dv.getUint16(o); o += 2;
      const id = new TextDecoder().decode(b.subarray(o, o + idLen)); o += idLen;
      const jl = dv.getInt32(o); o += 4;
      const jpeg = b.slice(o, o + jl); o += jl;
      const f = () => { const v = dv.getFloat32(o); o += 4; return v; };
      const img = { id, cx: f(), cy: f(), w: f(), h: f(), rotation: f(), kind: 0 };
      if (version >= 3) { // icone: 1 = audio (clip m4a incorporata), 2 = posizione
        img.kind = b[o++];
        img.lat = dv.getFloat64(o); o += 8;
        img.lon = dv.getFloat64(o); o += 8;
        const ll = dv.getUint16(o); o += 2;
        img.label = new TextDecoder().decode(b.subarray(o, o + ll)); o += ll;
      }
      if (img.kind === 1) img.audio = jpeg;
      else if (img.kind === 0) img.bitmap = await createImageBitmap(new Blob([jpeg], { type: "image/jpeg" }));
      images.push(img);
    }
  }
  return { version, width, height, strokes, images };
}

/** Area verticale occupata (per ritagliare le anteprime come nell'app). */
export function contentBounds(doc) {
  let top = Infinity, bottom = -Infinity;
  for (const s of doc.strokes) for (const p of s.points) { top = Math.min(top, p.y + s.dy); bottom = Math.max(bottom, p.y + s.dy); }
  for (const im of doc.images) { const r = Math.hypot(im.w, im.h) / 2; top = Math.min(top, im.cy - r); bottom = Math.max(bottom, im.cy + r); }
  if (top === Infinity) return { top: 0, bottom: 0 };
  return { top: Math.max(0, top - 24), bottom: bottom + 24 };
}

const argbToCss = (c) => `rgba(${(c >>> 16) & 255},${(c >>> 8) & 255},${c & 255},${((c >>> 24) & 255) / 255})`;

/**
 * Disegna il documento su un canvas. Approssimazione del pennello di Ink: segmenti con estremi
 * arrotondati; per la penna lo spessore segue la pressione come in TomboBrushes.pen (0,3× – 1,7×).
 */
export function renderTink(canvas, doc, { crop = true, maxHeightRatio = 1.4, background = null, logicalHeight = null } = {}) {
  const cssW = canvas.clientWidth || canvas.width;
  const { top, bottom } = crop ? contentBounds(doc) : { top: 0, bottom: logicalHeight ?? doc.height };
  // logicalHeight: per le annotazioni su foto l'area è quella della foto (1000 × altezza/larghezza),
  // non doc.height (che nell'app può includere lo spazio visibile sotto la foto).
  const usedH = crop ? Math.min(Math.max(bottom - top, 120), doc.width * maxHeightRatio) : (logicalHeight ?? doc.height);
  const scale = cssW / doc.width;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(usedH * scale * dpr);
  canvas.style.height = `${usedH * scale}px`;
  const g = canvas.getContext("2d");
  g.setTransform(dpr * scale, 0, 0, dpr * scale, 0, -top * scale * dpr);
  g.clearRect(0, top, doc.width, usedH);
  if (background) g.drawImage(background, 0, 0, doc.width, doc.width * background.height / background.width);
  for (const im of doc.images) {
    g.save(); g.translate(im.cx, im.cy); g.rotate(im.rotation * Math.PI / 180);
    if (im.kind) drawMarkerIcon(g, im); else g.drawImage(im.bitmap, -im.w / 2, -im.h / 2, im.w, im.h);
    g.restore();
  }
  g.lineCap = "round"; g.lineJoin = "round";
  for (const s of doc.strokes) {
    g.strokeStyle = argbToCss(s.color);
    const pts = s.points;
    if (pts.length === 1) {
      g.fillStyle = g.strokeStyle; g.beginPath();
      g.arc(pts[0].x + s.dx, pts[0].y + s.dy, s.size / 2, 0, 2 * Math.PI); g.fill(); continue;
    }
    const pressureWidth = (p) => (s.kind === 0 ? s.size * (0.3 + 1.4 * Math.min(1, Math.max(0, p))) : s.size);
    if (s.kind !== 0) { // spessore costante: un unico percorso (evidenziatore senza sovrapposizioni più scure)
      g.lineWidth = s.size; g.beginPath(); g.moveTo(pts[0].x + s.dx, pts[0].y + s.dy);
      for (const p of pts.slice(1)) g.lineTo(p.x + s.dx, p.y + s.dy);
      g.stroke(); continue;
    }
    for (let i = 1; i < pts.length; i++) {
      g.lineWidth = pressureWidth((pts[i - 1].p + pts[i].p) / 2);
      g.beginPath(); g.moveTo(pts[i - 1].x + s.dx, pts[i - 1].y + s.dy); g.lineTo(pts[i].x + s.dx, pts[i].y + s.dy); g.stroke();
    }
  }
  return { top, scale };
}

/** Icona tonda di un elemento senza aspetto proprio: blu con "play" per l'audio, rossa con puntatore per la posizione. */
function drawMarkerIcon(g, im) {
  const r = Math.min(im.w, im.h) / 2, k = r / 96;
  g.fillStyle = im.kind === 1 ? "#1e88e5" : "#e53935";
  g.beginPath(); g.arc(0, 0, r - 2 * k, 0, 2 * Math.PI); g.fill();
  g.lineWidth = 4 * k; g.strokeStyle = "#fff"; g.stroke();
  g.fillStyle = "#fff"; g.beginPath();
  if (im.kind === 1) { g.moveTo(-24 * k, -40 * k); g.lineTo(44 * k, 0); g.lineTo(-24 * k, 40 * k); }
  else {
    g.moveTo(0, 52 * k); g.bezierCurveTo(-12 * k, 30 * k, -40 * k, 6 * k, -40 * k, -20 * k);
    g.arc(0, -20 * k, 40 * k, Math.PI, 0); g.bezierCurveTo(40 * k, 6 * k, 12 * k, 30 * k, 0, 52 * k);
  }
  g.closePath(); g.fill();
  if (im.kind === 2) { g.fillStyle = "#e53935"; g.beginPath(); g.arc(0, -20 * k, 14 * k, 0, 2 * Math.PI); g.fill(); }
}

/** Icona audio/posizione sotto il punto (x, y) del foglio (l'ultima disegnata vince), oppure null. */
export function markerAt(doc, x, y) {
  for (let i = doc.images.length - 1; i >= 0; i--) {
    const im = doc.images[i];
    if (!im.kind) continue;
    const a = (-im.rotation * Math.PI) / 180, dx = x - im.cx, dy = y - im.cy;
    const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
    if (Math.abs(lx) <= im.w / 2 && Math.abs(ly) <= im.h / 2) return im;
  }
  return null;
}
