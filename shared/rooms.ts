// Indoor rooms: paint a floor, and its walls, trim and dark edges follow. Also ground made from the user's own tiles.
import type { MapDoc, OwnTerrain, Props } from './model.ts';
import { straight } from './model.ts';
import type { TerrainEdit } from './terrain.ts';

export const TRIMS = 'Maps/townInterior', WALLS = 'Maps/walls_and_floors';
export const WALLPAPERS = 112, FLOORS = 56, WALL_HEIGHT = 3;
const EDGE = new Set([64, 68, 2, 9, 11, 194, 193, 132, 160, 167, 96, 130, 0]), LIP = new Set([165, 161, 166, 162, 163]);
const paper = (n: number) => n % 16 + Math.floor(n / 16) * 48, floor = (n: number, x: number, y: number) => 336 + n % 8 * 2 + Math.floor(n / 8) * 32 + x % 2 + y % 2 * 16;
const FLOOR = /^room (\d+) (\d+)$/;
const edited = (d: MapDoc, out: Map<string, TerrainEdit>) => [...out.values()].filter(e => { const l = d.layers.find(q => q.id === e.layer), i = e.y * d.w + e.x; return (l?.cells[i] ?? 0) !== e.cell || JSON.stringify(l?.props[i] ?? {}) !== JSON.stringify(e.props ?? {}); });

/** What a tile is to its room: its floor, or a wall or edge that belongs to one. */
export function roomAt(d: MapDoc, x: number, y: number): 'room' | 'room-wall' | null {
  const m = x >= 0 && y >= 0 && x < d.w && y < d.h ? d.layers.find(l => l.id === 'Back')?.props[y * d.w + x]?.['@terrain'] : undefined;
  return !m ? null : FLOOR.test(m) ? 'room' : m === 'room-wall' ? 'room-wall' : null;
}
export const isRoomTile = (image: string, tile: number) => image === TRIMS ? EDGE.has(tile) || LIP.has(tile) : image === WALLS;

/** `trims` and `walls` say where the two tilesheets start in this map. */
export function paintRoom(d: MapDoc, trims: number, walls: number, style: { wall: number; floor: number }, points: { x: number; y: number }[], on: boolean): TerrainEdit[] {
  const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < d.w && y < d.h, layer = (id: string) => d.layers.find(l => l.id === id), back = layer('Back'), out = new Map<string, TerrainEdit>();
  points = points.filter(p => inMap(p.x, p.y)); if (!points.length) return [];
  const mark = new Map(points.map(p => [`${p.x},${p.y}`, on ? `room ${style.wall} ${style.floor}` : ''])), read = (x: number, y: number) => mark.get(`${x},${y}`) ?? (inMap(x, y) ? back?.props[y * d.w + x]?.['@terrain'] : '') ?? '';
  const floorAt = (x: number, y: number) => { const m = FLOOR.exec(read(x, y)); return m ? { wall: +m[1], floor: +m[2] } : null; };
  const wallAt = (x: number, y: number) => { if (floorAt(x, y)) return null; for (let n = 1; n <= WALL_HEIGHT; n++) { const f = floorAt(x, y + n); if (f) return { n, ...f }; } return null; };
  const inside = (x: number, y: number) => !!floorAt(x, y) || !!wallAt(x, y);
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  for (let y = Math.min(...ys) - WALL_HEIGHT - 1; y <= Math.max(...ys) + 1; y++) for (let x = Math.min(...xs) - 1; x <= Math.max(...xs) + 1; x++) {
    if (!inMap(x, y)) continue; const i = y * d.w + x, was = back?.props[i]?.['@terrain'] ?? '', f = floorAt(x, y), w = wallAt(x, y); let ground = 0, solid = -1, front = -1, solidFirst = trims, m = '';
    if (f) {
      m = `room ${f.wall} ${f.floor}`; ground = walls + floor(f.floor, x, y);
      if (!inside(x, y + 1)) { const l = inside(x - 1, y), r = inside(x + 1, y); front = !l && r ? 161 : l && !r ? 166 : !l ? 165 : inside(x + 1, y + 1) ? 162 : inside(x - 1, y + 1) ? 163 : 165; }
    } else if (w) {
      m = 'room-wall'; if (w.n === 1) { ground = walls + floor(w.floor, x, y); solid = paper(w.wall) + 32; solidFirst = walls; } else ground = walls + paper(w.wall) + (w.n === 3 ? 0 : 16);
    } else {
      const N = inside(x, y - 1), S = inside(x, y + 1), E = inside(x + 1, y), W = inside(x - 1, y), bottom = (q: number) => !!floorAt(q, y) && !inside(q, y + 1); let t = -1;
      if (E && W) t = 132; else if (N && E) t = 96; else if (N && W) t = 130; else if (E && S) t = 194; else if (W && S) t = 193;
      else if (S) t = 2; else if (E) t = bottom(x + 1) ? 160 : 64; else if (W) t = bottom(x - 1) ? 167 : 68; else if (N) t = 0;
      else if (inside(x + 1, y + 1)) t = 9; else if (inside(x - 1, y + 1)) t = 11;
      if (t >= 0) { m = 'room-wall'; solid = t; if (t) front = t; } else if (!/^room/.test(was)) continue;
    }
    const { '@terrain': _, ...rest } = straight(back?.props[i] ?? {}), props: Props = m ? { ...rest, '@terrain': m } : rest;
    out.set(`Back,${x},${y}`, { x, y, layer: 'Back', cell: ground, props });
    // furniture and pictures the user put here stay where they are
    const put = (id: string, first: number, tile: number) => { const now = layer(id)?.cells[i] ?? 0, ours = !now || (now >= trims && isRoomTile(TRIMS, now - trims) && now < trims + 2000) || (id === 'Buildings' && now >= walls && now < walls + 336 && /^room/.test(was)); if (ours) out.set(`${id},${x},${y}`, { x, y, layer: id, cell: tile < 0 ? 0 : first + tile }); };
    put('Buildings', solidFirst, solid); put('Front', trims, front);
  }
  return edited(d, out);
}

// --- ground from the user's own picture: 16 tiles, one for each mix of filled corners (1 top left, 2 top right, 4 bottom left, 8 bottom right) ---
const ownLayer = (t: OwnTerrain) => t.solid ? 'Buildings' : 'Back2', ownTile = (t: OwnTerrain, columns: number, mask: number) => (t.y + (mask >> 2)) * columns + t.x + (mask & 3);
export function ownAt(d: MapDoc, first: number, columns: number, t: OwnTerrain, x: number, y: number): number {
  const c = x >= 0 && y >= 0 && x < d.w && y < d.h ? d.layers.find(l => l.id === ownLayer(t))?.cells[y * d.w + x] ?? 0 : 0, i = c - first; if (!c || i < 0) return 0;
  const cx = i % columns - t.x, cy = Math.floor(i / columns) - t.y; return cx >= 0 && cy >= 0 && cx < 4 && cy < 4 ? cy * 4 + cx : 0;
}
export function paintOwn(d: MapDoc, first: number, columns: number, t: OwnTerrain, points: { x: number; y: number }[], on: boolean): TerrainEdit[] {
  points = points.filter(p => p.x >= 0 && p.y >= 0 && p.x < d.w && p.y < d.h); if (!points.length) return [];
  const xs = points.map(p => p.x), ys = points.map(p => p.y), x0 = Math.min(...xs) - 2, y0 = Math.min(...ys) - 2, x1 = Math.max(...xs) + 2, y1 = Math.max(...ys) + 2, filled = new Set<string>(), key = (x: number, y: number) => `${x},${y}`;
  const corners = (x: number, y: number) => [key(x, y), key(x + 1, y), key(x, y + 1), key(x + 1, y + 1)], out = new Map<string, TerrainEdit>(), before = new Map<string, number>();
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const m = ownAt(d, first, columns, t, x, y); before.set(key(x, y), m); corners(x, y).forEach((c, n) => { if (m >> n & 1) filled.add(c); }); }
  for (const p of points) for (const c of corners(p.x, p.y)) if (on) filled.add(c); else filled.delete(c);
  for (let y = y0 + 1; y < y1; y++) for (let x = x0 + 1; x < x1; x++) { if (x < 0 || y < 0 || x >= d.w || y >= d.h) continue; const m = corners(x, y).reduce((a, c, n) => a | (filled.has(c) ? 1 << n : 0), 0); if (m !== before.get(key(x, y))) out.set(key(x, y), { x, y, layer: ownLayer(t), cell: m ? first + ownTile(t, columns, m) : 0 }); }
  return edited(d, out);
}
/** A picture with all 16 tiles roughed out, for the user to paint over. */
export function ownTemplate(colour: [number, number, number]): Uint8ClampedArray {
  const px = new Uint8ClampedArray(64 * 64 * 4);
  for (let mask = 1; mask < 16; mask++) {
    const c = (n: number) => mask >> n & 1, full = (x: number, y: number) => { const u = (x + .5) / 16, v = (y + .5) / 16; return c(0) * (1 - u) * (1 - v) + c(1) * u * (1 - v) + c(2) * (1 - u) * v + c(3) * u * v; };
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const k = full(x, y); if (k < .5) continue; const i = (((mask >> 2) * 16 + y) * 64 + (mask & 3) * 16 + x) * 4, speck = (x * 7 + y * 13 + x * y * 3) % 11, light = k < .62 ? .68 : speck === 0 ? 1.14 : speck === 5 ? .88 : 1;
      colour.forEach((v, n) => { px[i + n] = v * light; }); px[i + 3] = 255;
    }
  }
  return px;
}
