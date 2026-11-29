// Mappa a tessere raster OpenStreetMap (nessuna chiave API né libreria): trascinamento, zoom e puntatore.
// Privacy: le tessere sono richieste a tile.openstreetmap.org, quindi quel server vede la zona (non la nota).
const TILE = 256;
const worldX = (lon, z) => ((lon + 180) / 360) * TILE * 2 ** z;
const worldY = (lat, z) => {
  const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * TILE * 2 ** z;
};

const PIN_SVG = '<svg viewBox="0 0 24 34" width="30" height="42" aria-hidden="true"><path d="M12 33C12 33 2 20 2 12a10 10 0 0 1 20 0c0 8-10 21-10 21z" fill="#e53935" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="#fff"/></svg>';

export const formatCoords = (lat, lon) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
export const osmLink = (lat, lon, z = 16) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=${z}/${lat}/${lon}`;

/** Elemento DOM con la mappa centrata su (lat, lon) e il puntatore sulla posizione. */
export function mapView(lat, lon, { zoom = 16, interactive = false, height = 180 } = {}) {
  const root = document.createElement("div");
  root.className = "map";
  root.style.cssText = `position:relative;overflow:hidden;background:#e8e4dc;height:${height}px;touch-action:none;` + (interactive ? "cursor:grab;" : "");
  const layer = document.createElement("div");
  const pin = document.createElement("div");
  pin.innerHTML = PIN_SVG;
  pin.style.cssText = "position:absolute;transform:translate(-50%,-100%);pointer-events:none;line-height:0";
  const credit = document.createElement("div");
  credit.textContent = "© OpenStreetMap";
  credit.style.cssText = "position:absolute;left:6px;bottom:4px;font-size:10px;background:#ffffffb0;padding:0 4px;border-radius:3px;color:#333";
  root.append(layer, pin, credit);

  let z = zoom, panX = 0, panY = 0;
  const tiles = new Map();
  function render() {
    const w = root.clientWidth, h = root.clientHeight;
    if (!w || !h) return;
    const px = worldX(lon, z), py = worldY(lat, z);
    const left = px + panX - w / 2, top = py + panY - h / 2;
    const n = 2 ** z, want = new Set();
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + h) / TILE); ty++) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w) / TILE); tx++) {
        const key = `${z}/${((tx % n) + n) % n}/${ty}`;
        const id = `${z}/${tx}/${ty}`;
        want.add(id);
        let img = tiles.get(id);
        if (!img) {
          img = document.createElement("img");
          img.alt = ""; img.draggable = false; img.referrerPolicy = "origin";
          img.src = `https://tile.openstreetmap.org/${key}.png`;
          img.style.cssText = `position:absolute;width:${TILE}px;height:${TILE}px;user-select:none`;
          layer.append(img); tiles.set(id, img);
        }
        img.style.left = `${tx * TILE - left}px`; img.style.top = `${ty * TILE - top}px`;
      }
    }
    for (const [id, img] of tiles) if (!want.has(id)) { img.remove(); tiles.delete(id); }
    pin.style.left = `${px - left}px`; pin.style.top = `${py - top}px`;
  }
  new ResizeObserver(render).observe(root);

  if (interactive) {
    let drag = null;
    root.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY }; root.setPointerCapture(e.pointerId); root.style.cursor = "grabbing"; });
    root.addEventListener("pointermove", (e) => {
      if (!drag) return;
      panX -= e.clientX - drag.x; panY -= e.clientY - drag.y; drag = { x: e.clientX, y: e.clientY }; render();
    });
    const end = () => { drag = null; root.style.cursor = "grab"; };
    root.addEventListener("pointerup", end); root.addEventListener("pointercancel", end);
    const zoomBy = (d) => { z = Math.max(3, Math.min(19, z + d)); panX = 0; panY = 0; for (const i of tiles.values()) i.remove(); tiles.clear(); render(); };
    const btns = document.createElement("div");
    btns.style.cssText = "position:absolute;right:8px;top:8px;display:flex;flex-direction:column;gap:6px";
    for (const [label, d, title] of [["+", 1, "Avvicina"], ["−", -1, "Allontana"]]) {
      const b = document.createElement("button");
      b.textContent = label; b.title = title; b.type = "button";
      b.style.cssText = "width:36px;height:36px;border-radius:8px;border:1px solid #ccc;background:#fff;font-size:20px;cursor:pointer;color:#222";
      b.addEventListener("pointerdown", (e) => e.stopPropagation());
      b.addEventListener("click", () => zoomBy(d));
      btns.append(b);
    }
    root.append(btns);
    root.addEventListener("wheel", (e) => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1 : -1); }, { passive: false });
  }
  return root;
}
