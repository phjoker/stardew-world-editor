// Writes maps in the Tiled format (.tmx), which SMAPI and Content Patcher load directly.
import type { Anim, Layer, MapDoc, Props } from './model.ts';
import { sheetOf, turnOf } from './model.ts';
import { publicProps } from './terrain.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
const props = (p: Props, pad: string) => {
  const e = Object.entries(p);
  return e.length ? `${pad}<properties>\n${e.map(([k, v]) => `${pad} <property name="${esc(k)}" value="${esc(v)}"/>\n`).join('')}${pad}</properties>\n` : '';
};

/**
 * Tiled attaches an animation to a tile in the tileset, not to a spot on the map. The game often reuses a plain
 * tile as an animation's first frame, so give each animation a tile that nothing else on this map uses.
 */
function placeAnimations(doc: MapDoc): { hosts: Map<number, Anim>; hostOf: Map<string, number> } {
  const plain = new Set<number>();
  for (const l of doc.layers) l.cells.forEach((c, i) => { if (c && !l.anim[i]) plain.add(c); });
  const hosts = new Map<number, Anim>(), hostOf = new Map<string, number>();
  for (const l of doc.layers) for (const a of Object.values(l.anim)) {
    const key = JSON.stringify(a);
    if (hostOf.has(key)) continue;
    const sheet = sheetOf(doc, a.frames[0]);
    if (!sheet || a.frames.some(f => sheetOf(doc, f) !== sheet)) continue; // Tiled can't animate across tilesets
    const free = (g: number) => !plain.has(g) && !hosts.has(g);
    let host = a.frames.find(free);
    if (host === undefined) for (let g = sheet.first + sheet.count - 1; g >= sheet.first; g--) if (free(g) && !sheet.props[g - sheet.first]) { host = g; break; }
    if (host === undefined) continue;
    hosts.set(host, a); hostOf.set(key, host);
  }
  return { hosts, hostOf };
}

export function toTmx(doc: MapDoc, imageSource: (image: string) => string, imageSize: (image: string) => { w: number; h: number }): string {
  const { hosts, hostOf } = placeAnimations(doc);
  let nextId = 1, out = `<?xml version="1.0" encoding="UTF-8"?>\n<map version="1.10" orientation="orthogonal" renderorder="right-down" width="${doc.w}" height="${doc.h}" tilewidth="16" tileheight="16" infinite="0">\n`;
  out += props(doc.props, ' ');
  for (const s of doc.sheets) {
    const { w, h } = imageSize(s.image);
    out += ` <tileset firstgid="${s.first}" name="${esc(s.id)}" tilewidth="16" tileheight="16" tilecount="${s.count}" columns="${s.columns}">\n  <image source="${esc(imageSource(s.image))}" width="${w}" height="${h}"/>\n`;
    const ids = new Set(Object.keys(s.props).map(Number));
    for (const g of hosts.keys()) if (g >= s.first && g < s.first + s.count) ids.add(g - s.first);
    for (const id of [...ids].sort((a, b) => a - b)) {
      const a = hosts.get(s.first + id);
      out += `  <tile id="${id}">\n${props(s.props[id] ?? (a ? s.props[a.frames[0] - s.first] : undefined) ?? {}, '   ')}`;
      if (a) out += `   <animation>\n${a.frames.map(f => `    <frame tileid="${f - s.first}" duration="${a.interval}"/>\n`).join('')}   </animation>\n`;
      out += '  </tile>\n';
    }
    out += ' </tileset>\n';
  }
  for (const l of doc.layers) {
    const gid = (l2: Layer, i: number) => { const a = l2.anim[i], g = (a && hostOf.get(JSON.stringify(a))) || l2.cells[i], t = g ? turnOf(l2.props[i]) : 0; return g + (t & 1 ? 0x80000000 : 0) + (t & 2 ? 0x40000000 : 0) + (t & 4 ? 0x20000000 : 0); };
    const rows: string[] = [];
    for (let y = 0; y < doc.h; y++) rows.push(Array.from({ length: doc.w }, (_, x) => gid(l, y * doc.w + x)).join(','));
    out += ` <layer id="${nextId++}" name="${esc(l.id)}" width="${doc.w}" height="${doc.h}">\n  <data encoding="csv">\n${rows.join(',\n')}\n</data>\n </layer>\n`;
  }
  let objectId = 1;
  for (const l of doc.layers) {
    const cells = Object.entries(l.props).map(([at, p]) => [at, publicProps(p)] as const).filter(([at, p]) => l.cells[+at] && Object.keys(p).length);
    if (!cells.length) continue;
    out += ` <objectgroup id="${nextId++}" name="${esc(l.id)}">\n`;
    for (const [at, p] of cells) out += `  <object id="${objectId++}" name="TileData" x="${(+at % doc.w) * 16}" y="${Math.floor(+at / doc.w) * 16}" width="16" height="16">\n${props(p, '   ')}  </object>\n`;
    out += ' </objectgroup>\n';
  }
  return out + '</map>\n';
}
