// Reads maps made in Tiled (.tmx), following what the game's own loader does with them.
// Works on text alone, so the browser, the server and the tests can all use it.
import type { Anim, Layer, MapDoc, Props, Sheet } from './model.ts';
import { MOD, sheetOf, turned } from './model.ts';

interface Node { name: string; attrs: Record<string, string>; kids: Node[]; text: string }
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const plainText = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(lt|gt|amp|quot|apos));/gi, (all, dec, hex, name) => { if (name) return NAMED[name.toLowerCase()]; const n = dec ? +dec : parseInt(hex, 16); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all; });
/** A small XML reader. It knows no document types or own entities, which is how XML files are made to misbehave. */
export function parseXml(src: string): Node {
  const bad = () => new Error("That file is damaged, or it isn't a Tiled file."), top: Node = { name: '', attrs: {}, kids: [], text: '' }, open = [top];
  if (/<!(DOCTYPE|ENTITY)/i.test(src)) throw bad();
  const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([^\s<>/=]+)((?:\s+[^\s<>/=]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/y;
  if (src.charCodeAt(0) === 0xfeff) token.lastIndex = 1;
  while (token.lastIndex < src.length) {
    const m = token.exec(src), now = open.at(-1)!; if (!m) throw bad();
    if (m[1] !== undefined) now.text += m[1]; else if (m[6] !== undefined) now.text += plainText(m[6]);
    else if (m[2]) { if (open.length < 2 || now.name !== m[3]) throw bad(); open.pop(); }
    else if (m[3]) {
      const node: Node = { name: m[3], attrs: Object.create(null), kids: [], text: '' }; for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[a[1]] = plainText(a[2] ?? a[3]);
      now.kids.push(node); if (!m[5]) { if (open.length > 60) throw bad(); open.push(node); }
    }
  }
  if (open.length > 1 || top.kids.length !== 1) throw bad(); return top.kids[0];
}

const all = (n: Node, name: string) => n.kids.filter(k => k.name === name), num = (v: string | undefined, or = 0) => { const n = Number(v); return v !== undefined && Number.isFinite(n) ? n : or; };
/** The notes on something. The editor and the game keep notes of their own on tiles that start with @, which a file has no say in. */
function propsOf(n: Node, own = false): Props {
  const out: Props = {};
  for (const p of all(n, 'properties').flatMap(q => all(q, 'property'))) {
    const k = p.attrs.name; if (!k || (k.startsWith('@') && !own) || k === '__proto__' || p.attrs.type === 'class') continue;
    const v = p.attrs.value ?? p.text; out[k] = p.attrs.type === 'bool' ? /^true$/i.test(v) ? 'True' : 'False' : v; // the game reads a tick box as True or False
  }
  return out;
}
/** Joins a path to the folder it was written in, such as "../art/a.png" in "maps". */
export const joinPath = (dir: string, file: string) => { const out: string[] = []; for (const s of `${dir}/${file.replace(/\\/g, '/')}`.split('/')) if (s === '..' && out.length && out.at(-1) !== '..') out.pop(); else if (s && s !== '.') out.push(s); return out.join('/'); };
export const dirOf = (file: string) => file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';

async function unpack(b: Uint8Array<ArrayBuffer>, how: 'deflate' | 'gzip', size: number) {
  const out = new Uint8Array(size), r = new Blob([b]).stream().pipeThrough(new DecompressionStream(how)).getReader(); let at = 0;
  for (;;) { const { done, value } = await r.read(); if (done) break; if (at + value.length > size) { void r.cancel().catch(() => {}); throw new Error('A layer of that map holds more tiles than fit on it.'); } out.set(value, at); at += value.length; }
  if (at !== size) throw new Error('A layer of that map is cut off.'); return out;
}
async function gidsOf(data: Node, n: number): Promise<number[]> {
  const { encoding, compression } = data.attrs; let out: number[];
  if (!encoding) out = all(data, 'tile').map(t => num(t.attrs.gid));
  else if (encoding === 'csv') out = data.text.split(',').map(s => Number(s.trim() || NaN));
  else if (encoding === 'base64') {
    if (compression && compression !== 'zlib' && compression !== 'gzip') throw new Error(`That map is packed with ${compression}, which the game can't read either. In Tiled, choose Map > Map Properties, set "Tile Layer Format" to CSV, and save it again.`);
    let raw: Uint8Array<ArrayBuffer>; try { raw = Uint8Array.from(atob(data.text.replace(/\s/g, '')), c => c.charCodeAt(0)); } catch { throw new Error('A layer of that map is damaged.'); }
    if (compression) raw = await unpack(raw, compression === 'zlib' ? 'deflate' : 'gzip', n * 4); if (raw.length !== n * 4) throw new Error('A layer of that map is cut off.');
    const v = new DataView(raw.buffer); out = Array.from({ length: n }, (_, i) => v.getUint32(i * 4, true));
  } else throw new Error("That map's tiles are written in a way the editor doesn't know. Save it again in Tiled with CSV as the tile layer format.");
  if (out.length !== n || out.some(g => !Number.isInteger(g) || g < 0 || g > 0xffffffff)) throw new Error('A layer of that map is damaged or cut off.'); return out;
}

const many = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`, DRAWN = /^((Back|Buildings|Paths|Front|AlwaysFront)-?\d*|Set-Up|Main-?Event)$/;
/**
 * Reads a map. The `image` of every tileset is still the path to its picture, seen from the map's own folder.
 * `tileset` gives the text of a .tsx file; those it doesn't have come back in `needs`, and there is no map yet.
 */
export async function readTiled(text: string, tileset: (path: string) => Promise<string | null> | string | null): Promise<{ doc: MapDoc | null; notes: string[]; needs: string[] }> {
  const map = parseXml(text), notes: string[] = [], needs: string[] = []; if (map.name !== 'map') throw new Error(map.name === 'tileset' ? 'That is a tileset. Choose the map that uses it, which ends in .tmx.' : "That isn't a map made in Tiled.");
  if (map.attrs.infinite === '1') throw new Error("That map is infinite, which the game can't use. In Tiled, choose Map > Map Properties, untick Infinite, and save it again.");
  if (map.attrs.orientation && map.attrs.orientation !== 'orthogonal') throw new Error('The game only has maps seen straight on, which Tiled calls orthogonal.');
  if (num(map.attrs.tilewidth, 16) !== 16 || num(map.attrs.tileheight, 16) !== 16) throw new Error("The game's tiles are 16 by 16 pixels, and that map uses another size.");
  const w = num(map.attrs.width), h = num(map.attrs.height); if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 500 || h > 500) throw new Error('A map can be up to 500 by 500 tiles.');

  const sheets: Sheet[] = [], anims = new Map<number, Anim>(), sets = all(map, 'tileset'); if (sets.length > 200) throw new Error('That map has too many tilesets.');
  for (const [i, ref] of sets.entries()) {
    const first = num(ref.attrs.firstgid); let set = ref, dir = '';
    if (ref.attrs.source) { const file = joinPath('', ref.attrs.source), body = await tileset(file); if (body === null) { needs.push(file); continue; } set = parseXml(body); dir = dirOf(file); if (set.name !== 'tileset') throw new Error(`"${file}" isn't a Tiled tileset.`); }
    const name = set.attrs.name || `Tileset ${i + 1}`, image = all(set, 'image')[0]; if (!image?.attrs.source) throw new Error(`The tileset "${name}" isn't made from one picture, and the game can only use ones that are.`);
    if (num(set.attrs.tilewidth, 16) !== 16 || num(set.attrs.tileheight, 16) !== 16 || num(set.attrs.margin) || num(set.attrs.spacing)) throw new Error(`The tileset "${name}" needs tiles of 16 by 16 pixels with no space around or between them.`);
    const columns = num(set.attrs.columns) || Math.floor(num(image.attrs.width) / 16) || 1, next = Math.min(...sets.map(s => num(s.attrs.firstgid)).filter(g => g > first)), count = num(set.attrs.tilecount) || columns * Math.floor(num(image.attrs.height) / 16) || (Number.isFinite(next) ? next - first : 0);
    if (!Number.isInteger(first) || first < 1 || !Number.isInteger(columns) || columns < 1 || !Number.isInteger(count) || count < 1 || count > 1e6 || sheets.some(s => first < s.first + s.count && s.first < first + count)) throw new Error(`The tileset "${name}" is damaged.`);
    let id = name; for (let n = 2; sheets.some(s => s.id.toLowerCase() === id.toLowerCase()); n++) id = `${name}_${n}`;
    const sheet: Sheet = { id, image: joinPath(dir, image.attrs.source), first, columns, count, props: {} }; sheets.push(sheet);
    for (const t of all(set, 'tile')) {
      const at = num(t.attrs.id, -1), p = propsOf(t), frames = all(t, 'animation').flatMap(a => all(a, 'frame')); if (!Number.isInteger(at) || at < 0 || at >= count) continue;
      const list = frames.map(f => first + num(f.attrs.tileid, -1)); if (list.length && list.every(g => sheetOf({ sheets: [sheet] } as MapDoc, g))) anims.set(first + at, { interval: Math.max(1, Math.round(num(frames[0].attrs.duration, 100))), frames: list });
      if (Object.keys(p).length) sheet.props[at] = p;
    }
    // an animation may sit on a tile that never shows itself, so what's noted there belongs to its first frame
    for (const [g, a] of anims) { const at = g - first; if (at < 0 || at >= count || !sheet.props[at] || a.frames.includes(g)) continue; sheet.props[a.frames[0] - first] ??= sheet.props[at]; delete sheet.props[at]; }
  }
  if (needs.length) return { doc: null, notes, needs };

  const layers: Layer[] = [], groups: Node[] = []; let lost = 0, pictures = 0, grouped = 0, looks = 0;
  const walk = async (n: Node, inside: boolean): Promise<void> => { for (const k of n.kids) {
    if (k.name === 'group') await walk(k, true); else if (k.name === 'objectgroup') groups.push(k); else if (k.name === 'imagelayer') pictures++; if (k.name !== 'layer') continue;
    const id = k.attrs.name || 'Layer', data = all(k, 'data')[0], lw = num(k.attrs.width, w), lh = num(k.attrs.height, h); if (!data || !(lw > 0 && lh > 0 && lw <= 500 && lh <= 500)) throw new Error(`The layer "${id}" is damaged.`);
    if (inside) grouped++; if (num(k.attrs.offsetx) || num(k.attrs.offsety) || num(k.attrs.opacity, 1) !== 1 || Object.keys(propsOf(k)).length) looks++;
    let l = layers.find(q => q.id === id); if (l) notes.push(`There were two layers called "${id}", which the game refuses, so they were put together.`); else { if (layers.length >= 60) throw new Error('That map has too many layers.'); layers.push(l = { id, visible: true, cells: new Array(w * h).fill(0), anim: {}, props: {} }); }
    (await gidsOf(data, lw * lh)).forEach((raw, i) => {
      const x = i % lw, y = Math.floor(i / lw), at = y * w + x, gid = raw % 0x10000000; if (!gid || x >= w || y >= h) return; if (!sheetOf({ sheets } as MapDoc, gid)) { lost++; return; }
      const a = anims.get(gid), turn = (raw >= 0x80000000 ? 1 : 0) + (Math.floor(raw / 0x40000000) % 2 ? 2 : 0) + (Math.floor(raw / 0x20000000) % 2 ? 4 : 0);
      l.cells[at] = a ? a.frames[0] : gid; if (a) l.anim[at] = a; else delete l.anim[at]; if (turn) l.props[at] = turned(turn); else delete l.props[at];
    });
  } };
  await walk(map, false); if (!layers.length) throw new Error('That map has no tiles on it.');

  let loose = 0, empty = 0;
  for (const g of groups) for (const o of all(g, 'object')) {
    const p = propsOf(o); if (!Object.keys(p).length) continue; const l = layers.find(q => q.id === (g.attrs.name ?? '')); if (o.attrs.name !== 'TileData' || !l) { loose++; continue; }
    const x0 = Math.floor(num(o.attrs.x) / 16), y0 = Math.floor(num(o.attrs.y) / 16), across = Math.min(500, Math.floor(num(o.attrs.width) / 16)), down = Math.min(500, Math.floor(num(o.attrs.height) / 16)); if (across < 1 || down < 1) { loose++; continue; }
    for (let y = y0; y < y0 + down; y++) for (let x = x0; x < x0 + across; x++) { const at = y * w + x; if (x < 0 || y < 0 || x >= w || y >= h) continue; if (!l.cells[at]) { empty++; continue; } l.props[at] = { ...l.props[at], ...p }; }
  }
  const odd = layers.filter(l => !DRAWN.test(l.id)).map(l => `"${l.id}"`); if (odd.length) notes.push(`The game doesn't draw ${odd.length > 1 ? 'layers' : 'a layer'} called ${odd.join(' or ')}. It only knows Back, Buildings, Paths, Front and AlwaysFront, with or without a number after them.`);
  if (grouped) notes.push(`${many(grouped, 'layer was', 'layers were')} taken out of a group, because the game skips groups.`);
  if (pictures) notes.push(`${many(pictures, 'picture layer was', 'picture layers were')} left out. Add the picture as tiles instead.`);
  if (looks) notes.push(`${many(looks, 'layer', 'layers')} had an offset, see-through setting or properties, which were left out.`);
  if (loose) notes.push(`${many(loose, 'object was', 'objects were')} left out. The game only reads objects named TileData that cover a tile and sit in a layer with the same name as a tile layer.`);
  if (empty) notes.push(`${many(empty, 'note sits', 'notes sit')} on a spot with no tile, so the game would skip ${empty === 1 ? 'it' : 'them'} and so did the editor.`);
  if (lost) notes.push(`${many(lost, 'tile', 'tiles')} didn't belong to any tileset and ${lost === 1 ? 'was' : 'were'} left out.`);
  return { doc: { w, h, props: propsOf(map, true), sheets, layers }, notes, needs };
}

/** Which tilesets have tiles on the map. */
export const sheetsInUse = (d: MapDoc) => { const used = new Set<Sheet>(); for (const l of d.layers) { for (const c of l.cells) { const s = c && sheetOf(d, c); if (s) used.add(s); } for (const a of Object.values(l.anim)) for (const f of a.frames) { const s = sheetOf(d, f); if (s) used.add(s); } } return used; };

export interface Picture { image: string; w: number; h: number }
/**
 * Moves a map that was just read onto pictures the editor knows. `find` gives the picture for a tileset, or null to leave its tiles out.
 * With `was`, the map takes the place of that one: tilesets stay the same, and so do the editor's own marks wherever the tile did.
 */
export function settle(read: MapDoc, find: (s: Sheet) => Picture | null, was?: MapDoc): { doc: MapDoc; lost: number } {
  const sheets: Sheet[] = was ? structuredClone(was.sheets) : [], home = new Map<Sheet, { from: Sheet; to: Sheet } | null>(); let lost = 0;
  for (const s of read.sheets) {
    const pic = find(s); if (!pic) { home.set(s, null); continue; } const columns = Math.floor(pic.w / 16), count = columns * Math.floor(pic.h / 16); if (!count) { home.set(s, null); continue; }
    const taken = new Set([...home.values()].map(v => v?.to)), hit = was && (sheets.find(q => !taken.has(q) && q.image === pic.image && q.id === s.id) ?? sheets.find(q => !taken.has(q) && q.image === pic.image));
    let to = hit; if (!to) { let id = s.id; for (let n = 2; sheets.some(q => q.id.toLowerCase() === id.toLowerCase()); n++) id = `${s.id}_${n}`; to = { id, image: pic.image, first: Math.max(1, ...sheets.map(q => q.first + q.count)), columns, count, props: {} }; sheets.push(to); }
    to.props = {}; home.set(s, { from: s, to }); for (const [k, p] of Object.entries(s.props)) { const n = move(+k, s, to); if (n >= 0) to.props[n] = p; }
  }
  const cell = (g: number) => { const s = g ? sheetOf(read, g) : undefined, m = s && home.get(s); if (!m) return 0; const n = move(g - s.first, s, m.to); return n < 0 ? 0 : m.to.first + n; };
  const layers = read.layers.map((l): Layer => {
    const old = was && was.w === read.w && was.h === read.h ? was.layers.find(q => q.id === l.id) : undefined, out: Layer = { id: l.id, visible: true, cells: l.cells.map(c => { const n = cell(c); if (c && !n) lost++; return n; }), anim: {}, props: {} };
    for (const [k, a] of Object.entries(l.anim)) { const frames = a.frames.map(cell); if (out.cells[+k] && frames.every(Boolean)) out.anim[k] = { interval: a.interval, frames }; }
    for (const [k, p] of Object.entries(l.props)) if (out.cells[+k]) out.props[k] = p;
    if (old) for (const [k, p] of Object.entries(old.props)) if (p['@terrain'] && old.cells[+k] === out.cells[+k]) out.props[k] = { ...out.props[k], '@terrain': p['@terrain'] };
    return out;
  });
  for (const id of was ? was.layers.map(l => l.id) : ['Back', 'Buildings', 'Paths', 'Front', 'AlwaysFront']) if (!layers.some(l => l.id === id)) layers.push({ id, visible: true, cells: new Array(read.w * read.h).fill(0), anim: {}, props: {} });
  return { doc: { ...read, sheets, layers }, lost };
}
/** A tile's number on a picture with another width. */
function move(i: number, from: Sheet, to: Sheet) { const x = i % from.columns, n = Math.floor(i / from.columns) * to.columns + x; return x < to.columns && n < to.count ? n : -1; }

/** Puts the stand-in for the mod's ID back wherever a file has the ID itself, as in "Warp 5 5 Me.MyMod_Cave". */
export function ownIds(d: MapDoc, ids: string[]): MapDoc {
  const re = new RegExp(`(^|[^\\w.])(?:${ids.map(i => i.replace(/[^\w]/g, '\\$&')).join('|')})(?=[_/])`, 'g'), fix = (p: Props): Props => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v.replace(re, (_, before) => before + MOD)]));
  const each = (r: Record<string, Props>) => Object.fromEntries(Object.entries(r).map(([k, p]) => [k, fix(p)]));
  return ids.length ? { ...d, props: fix(d.props), sheets: d.sheets.map(s => ({ ...s, props: each(s.props) })), layers: d.layers.map(l => ({ ...l, props: each(l.props) })) } : d;
}
