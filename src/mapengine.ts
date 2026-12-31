// Draws a map and applies edits to it. Tools live in WorldView; this file knows nothing about the UI around it.
import type { Anim, Layer, MapDoc, Props, Sheet, Stamp, StampCell } from '../shared/model.ts';
import { sheetOf, turnOf } from '../shared/model.ts';
import { S, getImage, imageVersion, markMap, newCanvas, record, seasonal } from './store.ts';

export const T = 16;
const rank = (id: string) => { const m = /^(Back|Buildings|Paths|Front|AlwaysFront)(-?\d*)$/.exec(id); return m ? ['Back', 'Buildings', 'Paths', 'Front', 'AlwaysFront'].indexOf(m[1]) * 100 + (+m[2] || 0) : 900; };
export const inOrder = (d: MapDoc) => [...d.layers].sort((a, b) => rank(a.id) - rank(b.id));

/** What the game creates for each marker on the Paths layer, checked against Stardew Valley 1.6.15. */
export interface Thing { index: number; name: string; group: string; art: (s: string) => { t: string; x: number; y: number; w: number; h: number; dx: number; dy: number }; tree?: string }
const obj = (i: number, size = 1) => () => ({ t: 'Maps/springobjects', x: (i % 24) * 16, y: Math.floor(i / 24) * 16, w: 16 * size, h: 16 * size, dx: 0, dy: 0 });
const tree = (file: (s: string) => string) => (s: string) => ({ t: `TerrainFeatures/${file(s)}`, x: 0, y: 0, w: 48, h: 96, dx: -1, dy: -5 });
const no = (s: string, n: number) => { const x = s === 'summer' && n === 3 ? 'spring' : s; return `tree${n}_${x}`; };
const four = (s: string) => ['spring', 'summer', 'fall', 'winter'].indexOf(s);
const fruit = (row: number) => (s: string) => ({ t: 'TileSheets/fruitTrees', x: 192 + four(s) * 48, y: row * 80, w: 48, h: 80, dx: -1, dy: -4 });
export const THINGS: Thing[] = [
  { index: 9, name: 'Oak tree', group: 'Trees', art: tree(s => no(s, 1)) },
  { index: 10, name: 'Maple tree', group: 'Trees', art: tree(s => no(s, 2)) },
  { index: 11, name: 'Pine tree', group: 'Trees', art: tree(s => no(s, 3)) },
  { index: 32, name: 'Mahogany tree', group: 'Trees', art: tree(s => no(s, 8)) },
  { index: 12, name: 'Palm tree', group: 'Trees', art: tree(() => 'tree_palm') },
  { index: 31, name: 'Island palm', group: 'Trees', art: tree(() => 'tree_palm2') },
  { index: 34, name: 'Cherry tree', group: 'Fruit trees', tree: 'fruit 628', art: fruit(0) },
  { index: 34, name: 'Apricot tree', group: 'Fruit trees', tree: 'fruit 629', art: fruit(1) },
  { index: 34, name: 'Orange tree', group: 'Fruit trees', tree: 'fruit 630', art: fruit(2) },
  { index: 34, name: 'Peach tree', group: 'Fruit trees', tree: 'fruit 631', art: fruit(3) },
  { index: 34, name: 'Pomegranate tree', group: 'Fruit trees', tree: 'fruit 632', art: fruit(4) },
  { index: 34, name: 'Apple tree', group: 'Fruit trees', tree: 'fruit 633', art: fruit(5) },
  { index: 24, name: 'Large bush', group: 'Bushes and grass', art: s => ({ t: 'TileSheets/bushes', ...(s === 'fall' ? { x: 48, y: 128 } : s === 'winter' ? { x: 0, y: 176 } : { x: 0, y: 128 }), w: 48, h: 48, dx: 0, dy: -2 }) },
  { index: 25, name: 'Medium bush', group: 'Bushes and grass', art: s => ({ t: 'TileSheets/bushes', x: (four(s) * 64) % 128, y: Math.floor(four(s) * 64 / 128) * 48, w: 32, h: 48, dx: 0, dy: -2 }) },
  { index: 26, name: 'Small bush', group: 'Bushes and grass', art: s => ({ t: 'TileSheets/bushes', x: four(s) * 32, y: 224, w: 16, h: 32, dx: 0, dy: -1 }) },
  { index: 22, name: 'Grass', group: 'Bushes and grass', art: s => ({ t: 'TerrainFeatures/grass', x: 0, y: [0, 20, 40, 80][four(s)], w: 15, h: 20, dx: 0, dy: -0.25 }) },
  { index: 13, name: 'Weeds', group: 'Bushes and grass', art: obj(674) },
  { index: 16, name: 'Stone', group: 'Rocks and wood', art: obj(343) },
  { index: 18, name: 'Twig', group: 'Rocks and wood', art: obj(294) },
  { index: 20, name: 'Boulder', group: 'Rocks and wood', art: obj(672, 2) },
  { index: 21, name: 'Large stump', group: 'Rocks and wood', art: obj(600, 2) },
  { index: 19, name: 'Hollow log', group: 'Rocks and wood', art: obj(602, 2) },
];
const alias: Record<number, number> = { 14: 13, 15: 13, 17: 16, 36: 22, 23: 9 };
export const thingAt = (index: number, p?: Props) => THINGS.find(t => t.index === (alias[index] ?? index) && (!t.tree || p?.SpawnTree?.startsWith(t.tree)));

// --- edits ---
interface Cell { at: number; layer: string; cell: number; anim?: Anim; props?: Props }
export type Edit = Omit<Cell, 'at'> & { x: number; y: number };

export const layerOf = (d: MapDoc, id: string) => d.layers.find(l => l.id === id);
const read = (l: Layer, at: number): Cell => ({ at, layer: l.id, cell: l.cells[at], anim: l.anim[at], props: l.props[at] });
function put(d: MapDoc, c: Cell) {
  let l = layerOf(d, c.layer);
  if (!l) { l = { id: c.layer, visible: true, cells: new Array(d.w * d.h).fill(0), anim: {}, props: {} }; d.layers.push(l); }
  l.cells[c.at] = c.cell;
  if (c.anim) l.anim[c.at] = c.anim; else delete l.anim[c.at];
  if (c.props && Object.keys(c.props).length) l.props[c.at] = c.props; else delete l.props[c.at];
}
let stroke: { asset: string; before: Map<string, Cell>; after: Map<string, Cell> } | null = null;
export function beginStroke(asset: string) { stroke = { asset, before: new Map(), after: new Map() }; }
/** Applies edits. Inside a stroke, many edits become one undo step. */
export function apply(asset: string, d: MapDoc, edits: Edit[]) {
  const own = !stroke; if (own) beginStroke(asset);
  for (const e of edits) {
    if (e.x < 0 || e.y < 0 || e.x >= d.w || e.y >= d.h) continue;
    const at = e.y * d.w + e.x, l = layerOf(d, e.layer), key = `${e.layer}:${at}`;
    const c: Cell = { at, layer: e.layer, cell: e.cell, anim: e.anim, props: e.props };
    if (!stroke!.before.has(key)) stroke!.before.set(key, l ? read(l, at) : { at, layer: e.layer, cell: 0 });
    put(d, c); stroke!.after.set(key, c); dirtyCells.push(c);
  }
  if (own) endStroke(d); else redraw();
}
export function endStroke(d: MapDoc) {
  const s = stroke; stroke = null;
  if (!s || !s.after.size) return;
  const run = (cells: Iterable<Cell>) => { for (const c of cells) { put(d, c); dirtyCells.push(c); } markMap(s.asset); };
  record(`map:${s.asset}`, { undo: () => run(s.before.values()), redo: () => run(s.after.values()) });
  markMap(s.asset);
}
export function setProps(asset: string, d: MapDoc, props: Props) {
  const before = d.props; d.props = props; markMap(asset);
  record(`map:${asset}`, { undo: () => { d.props = before; markMap(asset); }, redo: () => { d.props = props; markMap(asset); } });
}

/** Finds the tileset on this map, or attaches it. */
export function useSheet(d: MapDoc, image: string): Sheet | null {
  const hit = d.sheets.find(s => s.image === image); if (hit) return hit; if (image.startsWith('SMAPI/')) return null; // another mod's private picture, which only its own maps can show
  const lib = S.sheets.find(s => s.image === image), tex = S.project?.textures[image];
  const info = lib ?? (tex && { id: image.split('/').pop()!, image, columns: Math.floor(tex.w / T), count: Math.floor(tex.w / T) * Math.floor(tex.h / T), props: {} });
  if (!info || !info.count) return null;
  let id = info.id; for (let n = 2; d.sheets.some(s => s.id === id); n++) id = `${info.id}_${n}`;
  const first = Math.max(1, ...d.sheets.map(s => s.first + s.count)), sheet = { ...info, id, first };
  d.sheets.push(sheet); return sheet;
}
export function toCell(d: MapDoc, gid: number, anim?: Anim, props?: Props): StampCell | null {
  const s = sheetOf(d, gid); if (!s) return null;
  const ref = (g: number) => { const f = sheetOf(d, g)!; return { img: f.image, idx: g - f.first }; };
  return { img: s.image, idx: gid - s.first, ...(anim ? { anim: { interval: anim.interval, frames: anim.frames.map(ref) } } : {}), ...(props ? { props } : {}) };
}
export function fromCell(d: MapDoc, c: StampCell): { cell: number; anim?: Anim; props?: Props } | null {
  const s = useSheet(d, c.img); if (!s || c.idx >= s.count) return null;
  const frames = c.anim?.frames.map(f => { const q = useSheet(d, f.img); return q ? q.first + f.idx : 0; });
  return { cell: s.first + c.idx, ...(frames?.every(Boolean) ? { anim: { interval: c.anim!.interval, frames } } : {}), ...(c.props ? { props: c.props } : {}) };
}
export function copyArea(d: MapDoc, name: string, x: number, y: number, w: number, h: number, only?: string[]): Stamp {
  const layers = inOrder(d).filter(l => !only || only.includes(l.id)).map(l => ({ id: l.id, cells: Array.from({ length: w * h }, (_, i) => { const at = (y + Math.floor(i / w)) * d.w + x + i % w; return l.cells[at] ? toCell(d, l.cells[at], l.anim[at], l.props[at]) : null; }) }));
  return { name, w, h, layers: layers.filter(l => l.cells.some(Boolean)) };
}
export function stampEdits(d: MapDoc, s: Stamp, x: number, y: number, layer?: string): Edit[] {
  const out: Edit[] = [];
  for (const l of s.layers) l.cells.forEach((c, i) => {
    const v = c && fromCell(d, c); if (v) out.push({ x: x + i % s.w, y: y + Math.floor(i / s.w), layer: s.layers.length === 1 && layer && !s.fixed ? layer : l.id, ...v });
  });
  return out;
}

// --- drawing ---
let dirtyCells: Cell[] = [], redraw: () => void = () => {};
export function drawCell(g: CanvasRenderingContext2D, image: string, idx: number, x: number, y: number, size = T, turn = 0) {
  const src = getImage(seasonal(image)); if (!src) return;
  const cols = Math.floor(src.width / T); if (turn) { const m = turn & 1 ? -1 : 1, u = turn & 2 ? -1 : 1, h = size / 2; g.save(); g.translate(x + h, y + h); if (turn & 4) g.transform(0, u, m, 0, 0, 0); else g.scale(m, u); drawCell(g, image, idx, -h, -h, size); g.restore(); return; }
  g.drawImage(src, (idx % cols) * T, Math.floor(idx / cols) * T, T, T, x, y, size, size);
}
export function drawStamp(g: CanvasRenderingContext2D, s: Stamp, size: number, ox = 0, oy = 0) {
  for (const l of s.layers) l.cells.forEach((c, i) => {
    if (!c) return; const x = ox + (i % s.w) * size, y = oy + Math.floor(i / s.w) * size;
    if (l.id === 'Paths') drawThing(g, c.idx, c.props, x, y, size); else drawCell(g, c.img, c.idx, x, y, size, turnOf(c.props));
  });
}
export function drawThing(g: CanvasRenderingContext2D, index: number, props: Props | undefined, x: number, y: number, size: number) {
  const t = thingAt(index, props);
  if (!t) { g.save(); g.globalAlpha *= 0.25; drawCell(g, 'Maps/paths', index, x, y, size); g.restore(); return; } // markers such as sounds and lights, which players never see
  const a = t.art(S.season), src = getImage(a.t); if (!src) return;
  const k = size / T; g.drawImage(src, a.x, a.y, a.w, a.h, x + a.dx * size, y + a.dy * size, a.w * k, a.h * k);
}

export class Renderer {
  private layers = new Map<string, HTMLCanvasElement>();
  private seen = { doc: null as MapDoc | null, images: -1, season: '' };
  constructor(onChange: () => void) { redraw = onChange; }
  private paint(d: MapDoc, l: Layer, at: number) {
    let c = this.layers.get(l.id); if (!c) this.layers.set(l.id, c = newCanvas(d.w * T, d.h * T));
    const g = c.getContext('2d')!, x = (at % d.w) * T, y = Math.floor(at / d.w) * T, gid = l.cells[at];
    g.clearRect(x, y, T, T);
    const s = gid && sheetOf(d, gid); if (s) drawCell(g, s.image, gid - s.first, x, y, T, turnOf(l.props[at]));
  }
  draw(g: CanvasRenderingContext2D, d: MapDoc, view: { x: number; y: number; zoom: number }, hidden: Set<string>, active: string | null) {
    if (this.seen.doc !== d || this.seen.images !== imageVersion || this.seen.season !== S.season) {
      this.layers.clear(); dirtyCells = [];
      for (const l of d.layers) if (l.id !== 'Paths') l.cells.forEach((c, i) => { if (c) this.paint(d, l, i); });
      this.seen = { doc: d, images: imageVersion, season: S.season };
    }
    for (const c of dirtyCells) { const l = layerOf(d, c.layer); if (l && l.id !== 'Paths') this.paint(d, l, c.at); }
    dirtyCells = [];
    const size = T * view.zoom;
    g.imageSmoothingEnabled = view.zoom < 1;
    for (const l of inOrder(d)) {
      if (hidden.has(l.id)) continue;
      g.globalAlpha = active && active !== l.id ? 0.3 : 1;
      if (l.id === 'Paths') { l.cells.forEach((c, i) => { const s = c && sheetOf(d, c); if (s) drawThing(g, c - s.first, l.props[i], (i % d.w) * size - view.x, Math.floor(i / d.w) * size - view.y, size); }); }
      else { const c = this.layers.get(l.id); if (c) g.drawImage(c, -view.x, -view.y, d.w * size, d.h * size); }
    }
    g.globalAlpha = 1;
  }
}

/** Whether the player is stopped by this tile. */
const thingOn = (d: MapDoc, at: number) => { const l = layerOf(d, 'Paths'), c = l?.cells[at], s = c ? sheetOf(d, c) : null; return s ? thingAt(c! - s.first, l!.props[at]) : undefined; };
/** The object whose picture covers a point, given in tiles. Lets a click on a tree's leaves find its trunk. */
export function thingUnder(d: MapDoc, px: number, py: number) {
  for (let y = Math.min(d.h - 1, Math.floor(py) + 5); y >= Math.max(0, Math.floor(py) - 3); y--) for (let x = Math.max(0, Math.floor(px) - 3); x <= Math.min(d.w - 1, Math.floor(px) + 1); x++) {
    const t = thingOn(d, y * d.w + x); if (!t) continue;
    const a = t.art(S.season), l = x + a.dx, u = y + a.dy; if (px >= l && py >= u && px < l + a.w / T && py < u + a.h / T) return { x, y };
  }
  return null;
}
export function blocked(d: MapDoc, x: number, y: number) {
  const at = y * d.w + x, tile = (id: string) => { const l = layerOf(d, id), c = l?.cells[at], s = c ? sheetOf(d, c) : null; return s ? { ...s.props[c! - s.first], ...l!.props[at] } as Props : null; };
  const back = tile('Back'), b = tile('Buildings'), t = thingOn(d, at);
  if (t && ((t.index >= 9 && t.index <= 12) || t.index >= 24 || (t.index >= 19 && t.index <= 21))) return true; // trees, bushes, logs and boulders
  if (b && !('Passable' in b) && !('Shadow' in b)) return true;
  return !back || 'Passable' in back || ('Water' in back && !b);
}
