// Terrain that joins itself up. Tables were checked against how often the game's own maps use each tile.
import type { Layer, MapDoc, Props } from './model.ts';
import { straight } from './model.ts';

export const OUTDOOR = 'Maps/spring_outdoorsTileSheet';
export interface TerrainEdit { x: number; y: number; layer: string; cell: number; props?: Props }
export interface Terrain { id: string; name: string; hint: string; icon: number[] }
type Blend = { layer: string; full: number[]; tiles: Record<number, number>; /** other ground that must surround this one */ ring?: string; under?: number };

// Corners: 1 top left, 2 top right, 4 bottom left, 8 bottom right. 15 means all four are this terrain.
const BLEND: Record<string, Blend> = {
  long: { layer: 'Back', full: [351], tiles: { 8: 325, 12: 326, 4: 327, 10: 350, 5: 352, 2: 375, 3: 376, 1: 377, 14: 328, 13: 378, 11: 403, 7: 353 } },
  path: { layer: 'Back', full: [227, 227, 227, 226], tiles: { 8: 200, 12: 201, 4: 203, 10: 225, 5: 228, 2: 250, 3: 251, 1: 253, 14: 202, 13: 177, 11: 252, 7: 178 } },
  dirt: { layer: 'Back', full: [681], tiles: { 8: 654, 12: 655, 4: 657, 10: 679, 5: 682, 2: 704, 3: 705, 1: 707, 14: 656, 13: 631, 11: 706, 7: 632 } },
  water: { layer: 'Buildings', full: [0], under: 1246, ring: 'path', tiles: { 8: 183, 12: 184, 4: 185, 10: 208, 5: 210, 2: 258, 3: 259, 1: 260, 14: 283, 13: 284, 11: 308, 7: 309 } },
};
const ORDER = ['long', 'path', 'dirt', 'water'];
const GRASS = 175;
export const TERRAINS: Terrain[] = [
  { id: 'path', name: 'Sandy path', hint: 'Drag to lay a path. Its edges blend into the grass.', icon: [200, 201, 203, 225, 227, 228, 250, 251, 253] },
  { id: 'dirt', name: 'Dirt path', hint: 'Drag to lay a dirt path.', icon: [654, 655, 657, 679, 681, 682, 704, 705, 707] },
  { id: 'long', name: 'Long grass', hint: 'Drag to paint a patch of darker grass.', icon: [325, 326, 327, 350, 351, 352, 375, 376, 377] },
  { id: 'water', name: 'Pond or river', hint: 'Drag to dig water. Banks and a sandy edge are added for you.', icon: [183, 184, 185, 208, 1246, 210, 258, 259, 260] },
  { id: 'cliff', name: 'Raised ground', hint: 'Drag to raise the ground. The rock face appears four tiles deep below it.', icon: [439, 413, 438, 466, 467, 469, 541, 542, 544] },
  { id: 'steps', name: 'Steps', hint: 'Drag down a rock face to cut steps people can climb.', icon: [339, 339, 339, 338, 338, 338, 339, 339, 339] },
  { id: 'fence', name: 'Wooden fence', hint: 'Drag to run a fence. Corners and ends join up.', icon: [358, 359, 360, 383, 384, 385] },
];
export const isTerrain = (id: string) => TERRAINS.some(t => t.id === id);

const CLIFF = new Set([439, 438, 413, 414, 391, 416, 394, 419, 441, 444, 415, 412]);
for (let d = 0; d < 4; d++) for (const t of [290, 291, 294, 295, 466, 467, 468, 469]) CLIFF.add(t + d * 25);
const FENCE = new Set([383, 384, 385, 386, 411, 436]), FENCE_TOP = new Set([358, 359, 360, 361]);
const STEPS = new Set([338, 339]);
const DEPTH = 4;

/**
 * Adds terrain at the given tiles, or takes it away, and returns every tile that has to change.
 * `first` is where the outdoor tilesheet starts in this map.
 */
export function paintTerrain(d: MapDoc, first: number, id: string, points: { x: number; y: number }[], on: boolean): TerrainEdit[] {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < d.w && y < d.h;
  points = points.filter(p => inside(p.x, p.y)); if (!points.length) return [];
  const layers = new Map(d.layers.map(l => [l.id, l] as [string, Layer])), out = new Map<string, TerrainEdit>();
  const raw = (l: string, x: number, y: number) => inside(x, y) ? out.get(`${l},${x},${y}`)?.cell ?? layers.get(l)?.cells[y * d.w + x] ?? 0 : 0;
  const idx = (l: string, x: number, y: number) => { const c = raw(l, x, y); return c >= first && c < first + 1975 ? c - first : -1; };
  const props = (l: string, x: number, y: number): Props => inside(x, y) ? (out.has(`${l},${x},${y}`) ? out.get(`${l},${x},${y}`)!.props : layers.get(l)?.props[y * d.w + x]) ?? {} : {};
  const set = (l: string, x: number, y: number, tile: number, p?: Props) => { if (inside(x, y)) out.set(`${l},${x},${y}`, { x, y, layer: l, cell: tile <= 0 ? 0 : first + tile, props: straight(p ?? marks(props(l, x, y))) }); };
  const pick = (list: number[], x: number, y: number) => list[Math.abs((x * 73856093) ^ (y * 19349663)) % list.length];

  if (id in BLEND) blend(); else if (id === 'fence') fence(); else cliff();
  // where water or rock replaced a fence, take the top of its posts away too
  if (id !== 'fence') for (const e of [...out.values()]) if (e.layer === 'Buildings' && FENCE.has((layers.get('Buildings')?.cells[e.y * d.w + e.x] ?? 0) - first) && !FENCE.has(e.cell - first) && FENCE_TOP.has(idx('Front', e.x, e.y - 1))) set('Front', e.x, e.y - 1, 0);
  return [...out.values()].filter(e => { const l = layers.get(e.layer), i = e.y * d.w + e.x; return (l?.cells[i] ?? 0) !== e.cell || JSON.stringify(l?.props[i] ?? {}) !== JSON.stringify(e.props ?? {}); });

  function blend() {
    // Corner points around the painted tiles, read from the tiles already there.
    const pad = 4, x0 = Math.min(...points.map(p => p.x)) - pad, y0 = Math.min(...points.map(p => p.y)) - pad, W = Math.max(...points.map(p => p.x)) + pad + 2 - x0, H = Math.max(...points.map(p => p.y)) + pad + 2 - y0;
    const at = (x: number, y: number) => (y - y0) * (W + 1) + x - x0, corners = (x: number, y: number) => [at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)];
    const grids = Object.fromEntries(ORDER.map(k => [k, new Uint8Array((W + 1) * (H + 1))])) as Record<string, Uint8Array>, was = new Map<string, string>();
    const maskOf = (k: string, x: number, y: number) => {
      const b = BLEND[k], t = idx(b.layer, x, y);
      if (b.under !== undefined && idx('Back', x, y) === b.under && t < 0) return 15;
      if (t < 0) return 0; if (b.full.includes(t)) return 15;
      return +(Object.entries(b.tiles).find(([, v]) => v === t)?.[0] ?? 0);
    };
    for (let y = y0; y < y0 + H; y++) for (let x = x0; x < x0 + W; x++) for (const k of ORDER) { const m = maskOf(k, x, y); if (m) { was.set(`${x},${y}`, k); corners(x, y).forEach((c, n) => { if (m >> n & 1) grids[k][c] = 1; }); } }
    // Banks sit on sand, so their dry corners count as path.
    for (let y = y0; y < y0 + H; y++) for (let x = x0; x < x0 + W; x++) { const m = maskOf('water', x, y); if (m) for (const c of corners(x, y)) grids.path[c] = 1; }
    const touched = new Set<string>(), g = grids[id];
    for (const p of points) for (const c of corners(p.x, p.y)) g[c] = on ? 1 : 0;
    if (on) for (const k of ORDER) if (ORDER.indexOf(k) > ORDER.indexOf(id)) for (const p of points) for (const c of corners(p.x, p.y)) grids[k][c] = 0;
    const each = (f: (x: number, y: number) => void) => { for (let y = y0; y < y0 + H; y++) for (let x = x0; x < x0 + W; x++) f(x, y); };
    const mask = (k: string, x: number, y: number) => corners(x, y).reduce((m, c, n) => m | (grids[k][c] << n), 0);
    for (let changed = true, n = 0; changed && n < 20; n++) {
      changed = false;
      each((x, y) => {
        for (const k of ORDER) {
          const m = mask(k, x, y), c = corners(x, y);
          if (m === 6 || m === 9) { for (const q of c) grids[k][q] = on || k !== id ? 1 : 0; changed = true; } // there is no tile for two opposite corners
          if (m && BLEND[k].ring) for (const q of c) if (!grids[BLEND[k].ring!][q]) { grids[BLEND[k].ring!][q] = 1; changed = true; }
          // two kinds of ground never share a tile: the later one in the list wins
          if (m) for (const o of ORDER.slice(0, ORDER.indexOf(k))) if (BLEND[k].ring !== o && mask(o, x, y)) { for (const q of c) grids[o][q] = 0; changed = true; }
        }
      });
    }
    each((x, y) => {
      if (!inside(x, y)) return;
      const water = mask('water', x, y), top = [...ORDER].reverse().find(k => k !== 'water' && mask(k, x, y));
      const old = was.get(`${x},${y}`);
      if (water) {
        const keep = maskOf('water', x, y) === water;
        if (!keep) { set('Back', x, y, BLEND.water.under!); set('Buildings', x, y, water === 15 ? 0 : BLEND.water.tiles[water]); touched.add(`${x},${y}`); }
        return;
      }
      if (maskOf('water', x, y)) set('Buildings', x, y, 0);
      if (top) { const m = mask(top, x, y); if (maskOf(top, x, y) !== m || old === 'water' || old !== top) set('Back', x, y, m === 15 ? pick(BLEND[top].full, x, y) : BLEND[top].tiles[m]); }
      else if (old) set('Back', x, y, GRASS);
    });
  }

  function fence() {
    const wet = (x: number, y: number) => idx('Back', x, y) === BLEND.water.under || CLIFF.has(idx('Buildings', x, y)) || Object.values(BLEND.water.tiles).includes(idx('Buildings', x, y));
    if (on) points = points.filter(p => !wet(p.x, p.y)); if (!points.length) return;
    const has = new Set<string>(), key = (x: number, y: number) => `${x},${y}`;
    const xs = points.map(p => p.x), ys = points.map(p => p.y), x0 = Math.min(...xs) - 2, x1 = Math.max(...xs) + 2, y0 = Math.min(...ys) - 2, y1 = Math.max(...ys) + 2;
    for (let y = y0 - 1; y <= y1 + 1; y++) for (let x = x0 - 1; x <= x1 + 1; x++) if (FENCE.has(idx('Buildings', x, y))) has.add(key(x, y));
    const before = new Set(has); for (const p of points) if (on) has.add(key(p.x, p.y)); else has.delete(key(p.x, p.y));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (before.has(key(x, y)) || has.has(key(x, y))) {
      if (!has.has(key(x, y))) { set('Buildings', x, y, 0); if (FENCE_TOP.has(idx('Front', x, y - 1)) && !has.has(key(x, y - 1))) set('Front', x, y - 1, 0); if (FENCE_TOP.has(idx('Front', x, y))) set('Front', x, y, 0); }
    }
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (has.has(key(x, y))) {
      const w = has.has(key(x - 1, y)), e = has.has(key(x + 1, y)), n = has.has(key(x, y - 1)), s = has.has(key(x, y + 1)), row = w || e;
      set('Buildings', x, y, row ? (w && e ? 384 : e ? 383 : 385) : s ? 386 : 436);
      if (row) set('Front', x, y - 1, w && e ? 359 : e ? 358 : 360); else if (!n) set('Front', x, y - 1, 361);
      const southRow = s && (has.has(key(x - 1, y + 1)) || has.has(key(x + 1, y + 1)));
      if (row && s && !southRow) set('Front', x, y, 361); else if (!southRow && FENCE_TOP.has(idx('Front', x, y)) && s === false) set('Front', x, y, 0);
    }
  }

  function cliff() {
    const mark = (x: number, y: number) => props('Back', x, y)['@terrain'];
    const put = (x: number, y: number, m: string | null) => { const { '@terrain': _, ...rest } = props('Back', x, y); const l = layers.get('Back'), c = raw('Back', x, y); out.set(`Back,${x},${y}`, { x, y, layer: 'Back', cell: c || (l ? first + GRASS : 0), props: m ? { ...rest, '@terrain': m } : rest }); };
    for (const p of points) {
      if (id === 'cliff') { if (on) { put(p.x, p.y, 'cliff'); if (STEPS.has(idx('Back', p.x, p.y))) set('Back', p.x, p.y, GRASS, props('Back', p.x, p.y)); } else if (mark(p.x, p.y)) put(p.x, p.y, null); }
      else if (on) put(p.x, p.y, 'steps'); else if (mark(p.x, p.y) === 'steps') { put(p.x, p.y, null); set('Back', p.x, p.y, GRASS, props('Back', p.x, p.y)); }
    }
    const high = (x: number, y: number) => mark(Math.max(0, Math.min(d.w - 1, x)), Math.max(0, Math.min(d.h - 1, y))) === 'cliff'; // raised ground runs on past the map's edge
    const stair = (x: number, y: number) => mark(x, y) === 'steps';
    const drop = (x: number, y: number) => { if (high(x, y)) return 0; for (let n = 1; n <= DEPTH; n++) if (high(x, y - n)) return y - n >= 0 ? n : 0; return 0; };
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    for (let y = Math.min(...ys) - 1; y <= Math.max(...ys) + DEPTH + 1; y++) for (let x = Math.min(...xs) - 1; x <= Math.max(...xs) + 1; x++) {
      if (!inside(x, y)) continue; const has = idx('Buildings', x, y); let t = 0;
      if (stair(x, y)) {
        set('Back', x, y, y % 2 ? 338 : 339, props('Back', x, y));
        if (CLIFF.has(has)) set('Buildings', x, y, 0); continue;
      }
      if (high(x, y)) {
        const n = high(x, y - 1), s = high(x, y + 1), w = high(x - 1, y), e = high(x + 1, y), l = drop(x - 1, y), r = drop(x + 1, y);
        if (!n && !w) t = 439; else if (!n && !e) t = 438; else if (!n) t = x % 2 ? 413 : 414;
        else if (!w) t = l ? 291 + (l - 1) * 25 : !s ? 441 : y % 2 ? 391 : 416;
        else if (!e) t = r ? 294 + (r - 1) * 25 : !s ? 444 : y % 2 ? 394 : 419;
        else if (!high(x - 1, y - 1)) t = 415; else if (!high(x + 1, y - 1)) t = 412;
        if ((!n && stair(x, y - 1)) || (!w && stair(x - 1, y)) || (!e && stair(x + 1, y))) t = 0;
      } else {
        const n = drop(x, y);
        if (n) { const o = (n - 1) * 25, open = (q: number) => !high(q, y) && !drop(q, y) && !stair(q, y) && q >= 0 && q < d.w; t = o + (high(x + 1, y) ? 290 : high(x - 1, y) ? 295 : open(x - 1) ? 466 : open(x + 1) ? 469 : x % 2 ? 467 : 468); }
      }
      if (t) set('Buildings', x, y, t); else if (CLIFF.has(has)) set('Buildings', x, y, 0);
    }
  }
}
/** Marks the editor keeps for itself, such as which tiles are raised. They are never exported. */
const marks = (p: Props): Props => Object.fromEntries(Object.entries(p).filter(([k]) => k.startsWith('@')));
export const publicProps = (p: Props | undefined): Props => Object.fromEntries(Object.entries(p ?? {}).filter(([k]) => !k.startsWith('@')));
/** Which terrain, if any, a tile belongs to, so Erase can take it away and close the gap. */
export function terrainAt(d: MapDoc, first: number, x: number, y: number): string | null {
  const i = y * d.w + x, l = (id: string) => (d.layers.find(q => q.id === id)?.cells[i] ?? 0) - first, m = d.layers.find(q => q.id === 'Back')?.props[i]?.['@terrain'];
  if (m) return m; if (FENCE.has(l('Buildings'))) return 'fence';
  // under a cliff's rock face, the raised ground it belongs to is a few tiles up
  if (CLIFF.has(l('Buildings'))) for (let n = 1; n <= DEPTH; n++) if (y >= n && d.layers.find(q => q.id === 'Back')?.props[i - n * d.w]?.['@terrain'] === 'cliff') return 'cliff-face';
  if (l('Back') === BLEND.water.under || Object.values(BLEND.water.tiles).includes(l('Buildings'))) return 'water';
  for (const k of ['dirt', 'path', 'long']) if (BLEND[k].full.includes(l('Back')) || Object.values(BLEND[k].tiles).includes(l('Back'))) return k;
  return null;
}

/** Whether the solid or front tile here was drawn by terrain (a fence, cliff edge or river bank), and not by something standing on it. */
export function isTerrainTile(tile: number) { return CLIFF.has(tile) || FENCE.has(tile) || FENCE_TOP.has(tile) || Object.values(BLEND.water.tiles).includes(tile); }
