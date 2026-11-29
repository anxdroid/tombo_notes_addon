// Formato note Tombo: una riga Markdown = un blocco (identico a NoteBlocks dell'app Android).
// Il rendering costruisce nodi DOM (mai innerHTML sul contenuto dell'utente).

export const INK = /^\[\[ink:([A-Za-z0-9-]+)]]$/;
export const IMG = /^\[\[img:([A-Za-z0-9-]+)]]$/;
export const AUDIO = /^\[\[audio:([A-Za-z0-9-]+)]]$/;
/** Posizione: [[geo:lat,lon]] oppure [[geo:lat,lon|etichetta]] (mappa con puntatore). */
export const GEO = /^\[\[geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:\|([^\]]*))?]]$/;
export const geoMarkup = (lat, lon, label = "") =>
  `[[geo:${lat.toFixed(6)},${lon.toFixed(6)}${label.replace(/[\[\]|\n]+/g, " ").trim() ? "|" + label.replace(/[\[\]|\n]+/g, " ").trim() : ""}]]`;
const CHECK = /^- \[([ xX])] (.*)$/;

export const inkFile = (id) => `${id}.tink`;
export const imgFile = (id) => `img-${id}.jpg`;
export const annotFile = (id) => `annot-${id}.tink`;
export const audioFile = (id) => `audio-${id}.m4a`;

export function parseLine(line) {
  const t = line.trim();
  let m;
  if ((m = INK.exec(t))) return { kind: "ink", id: m[1] };
  if ((m = IMG.exec(t))) return { kind: "img", id: m[1] };
  if ((m = AUDIO.exec(t))) return { kind: "audio", id: m[1] };
  if ((m = GEO.exec(t))) return { kind: "geo", lat: parseFloat(m[1]), lon: parseFloat(m[2]), label: m[3] || "" };
  if ((m = CHECK.exec(line))) return { kind: "check", checked: m[1] !== " ", text: m[2] };
  if (line.startsWith("### ")) return { kind: "h3", text: line.slice(4) };
  if (line.startsWith("## ")) return { kind: "h2", text: line.slice(3) };
  if (line.startsWith("# ")) return { kind: "h1", text: line.slice(2) };
  if (line.startsWith("- ") || line.startsWith("* ")) return { kind: "bullet", text: line.slice(2) };
  return { kind: "p", text: line };
}

export const parse = (md) => (md ? md.split("\n").map(parseLine) : []);

export function serializeBlock(b) {
  switch (b.kind) {
    case "ink": return `[[ink:${b.id}]]`;
    case "img": return `[[img:${b.id}]]`;
    case "audio": return `[[audio:${b.id}]]`;
    case "geo": return geoMarkup(b.lat, b.lon, b.label);
    case "check": return `${b.checked ? "- [x] " : "- [ ] "}${b.text}`;
    case "h1": return "# " + b.text;
    case "h2": return "## " + b.text;
    case "h3": return "### " + b.text;
    case "bullet": return "- " + b.text;
    default: return b.text;
  }
}
export const serialize = (blocks) => blocks.map(serializeBlock).join("\n");

/** Anteprima testuale per le schede (come NoteMarkup.preview nell'app). */
export function preview(md, max = 220) {
  return parse(md).map((b) => {
    switch (b.kind) {
      case "ink": return "✎"; case "img": return "🖼"; case "audio": return "🎤"; case "geo": return "📍";
      case "check": return (b.checked ? "☑ " : "☐ ") + b.text;
      case "bullet": return "• " + b.text;
      default: return b.text;
    }
  }).map((s) => s.replace(/\*\*|~~|(?<!\*)\*(?!\*)/g, "")).filter((s) => s.trim()).join("\n").slice(0, max);
}

/** Formattazione inline **grassetto**, *corsivo*, ~~barrato~~ come nodi DOM. */
export function inline(text) {
  const frag = document.createDocumentFragment();
  const re = /\*\*(?=\S)(.+?)(?<=\S)\*\*|~~(?=\S)(.+?)(?<=\S)~~|(?<![*\w])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?![*\w])/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) frag.append(text.slice(last, m.index));
    const el = document.createElement(m[1] ? "strong" : m[2] ? "s" : "em");
    el.textContent = m[1] ?? m[2] ?? m[3];
    frag.append(el);
    last = re.lastIndex;
  }
  if (last < text.length) frag.append(text.slice(last));
  return frag;
}

// ------------------------------------------------------------------------------------------
// Merge a tre vie per righe (porting di TextMerge.kt): nessun testo viene perso.
// ------------------------------------------------------------------------------------------

function matchMap(a, b) {
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const map = new Map();
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { map.set(i, j); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
  return map;
}

export function merge3(base, local, remote) {
  if (local === remote) return { text: local, conflicts: 0 };
  if (local === base) return { text: remote, conflicts: 0 };
  if (remote === base) return { text: local, conflicts: 0 };
  const b = base.split("\n"), l = local.split("\n"), r = remote.split("\n");
  const ml = matchMap(b, l), mr = matchMap(b, r);
  const out = [];
  let conflicts = 0, ib = 0, il = 0, ir = 0;
  const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  for (;;) {
    let s = ib;
    while (s < b.length && !(ml.has(s) && mr.has(s) && ml.get(s) >= il && mr.get(s) >= ir)) s++;
    const endL = s < b.length ? ml.get(s) : l.length;
    const endR = s < b.length ? mr.get(s) : r.length;
    const cb = b.slice(ib, s), cl = l.slice(il, endL), cr = r.slice(ir, endR);
    if (same(cl, cr)) out.push(...cl);
    else if (same(cl, cb)) out.push(...cr);
    else if (same(cr, cb)) out.push(...cl);
    else { conflicts++; out.push(...cl, ...cr.filter((x) => !cl.includes(x))); }
    if (s >= b.length) break;
    out.push(b[s]);
    ib = s + 1; il = endL + 1; ir = endR + 1;
  }
  return { text: out.join("\n"), conflicts };
}
