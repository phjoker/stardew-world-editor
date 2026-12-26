// Reads and writes projects, their backups, and the copies of the game's files that projects are built on.
import { constants, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { Json, MapDoc, Project, Sheet } from '../shared/model.ts';
import { byId, isNewMap, norm, slug } from '../shared/model.ts';
import type { ExportSource, Pixels } from '../shared/exporter.ts';
import { hasOwnCode } from '../shared/blueprints.ts';
import { mergeArt, mergeMap, mergeValue } from '../shared/rebase.ts';

export const root = path.resolve(import.meta.dirname, '..');
export const cache = path.join(root, '.cache/game');
/** What the user's own mods changed, laid over the game's files. */
export const modCache = path.join(root, '.cache/mods');
export const projectsDir = path.resolve(process.env.PROJECTS_DIR ?? path.join(root, 'projects'));

/** Parses JSON, refusing the one key that could change how every object behaves. */
export const parse = <T>(s: string) => JSON.parse(s, function (k, v) { if (k === '__proto__') throw new Error('That file has a name in it that is not allowed.'); return v; }) as T;
const json = <T>(f: string) => parse<T>(readFileSync(f, 'utf8'));
/** Asset names become single file names, so they can never point outside the project. */
const enc = (asset: string) => encodeURIComponent(asset).replace(/\*/g, '%2A');

let count = 0;
/** Windows won't replace a file while a virus scanner or another program is looking at it, which passes in a moment. */
function swap(from: string, to: string) { for (let tries = 0; ; tries++) try { renameSync(from, to); return; } catch (e) { if (process.platform !== 'win32' || tries > 8 || !/^(EPERM|EACCES|EBUSY)$/.test((e as NodeJS.ErrnoException).code ?? '')) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (tries + 1)); } }
/** Write beside the target, then swap, so a crash can't leave half a file. */
export function write(file: string, body: string | Uint8Array) {
  mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}-${++count}.tmp`;
  try { writeFileSync(tmp, body); swap(tmp, file); } catch (e) { rmSync(tmp, { force: true }); throw e; }
}
/** Joins a request path to a folder, refusing anything that escapes it. */
export function inside(base: string, rel: string) {
  const f = path.resolve(base, rel);
  if (rel.includes('\0') || (f !== base && !f.startsWith(base + path.sep))) throw new Error('Bad path');
  return f;
}
export function projectDir(id: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(id)) throw new Error('Bad project id');
  return path.join(projectsDir, id);
}
/** An asset name the editor may save, such as "Maps/Town". */
export function assetName(s: unknown): string {
  if (typeof s !== 'string' || !s || s.length > 180 || /[\0-\x1f]/.test(s) || s.split('/').some(p => p === '' || p === '.' || p === '..')) throw new Error('Bad asset name');
  return s;
}
export const mapFile = (id: string, asset: string) => path.join(projectDir(id), 'maps', enc(assetName(asset)) + '.json');
export const textureFile = (id: string, asset: string) => path.join(projectDir(id), 'textures', enc(assetName(asset)) + '.png');
const baseFile = (id: string, kind: 'maps' | 'textures' | 'data', asset: string) => path.join(projectDir(id), 'base', kind, enc(assetName(asset)) + (kind === 'textures' ? '.png' : '.json'));
const projectFile = (id: string) => path.join(projectDir(id), 'project.json');

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Checks the cards of a blueprint, however deep they go. */
const goodSteps = (list: unknown, deep = 0): boolean => Array.isArray(list) && deep < 60 && list.every(s => plain(s) && typeof s.id === 'string' && typeof s.kind === 'string' && plain(s.args ??= {}) && [s.yes, s.no].every(b => b === undefined || goodSteps(b, deep + 1)));
/** Checks that a project has the shape the editor expects, and fills in lists that older versions left out. */
export function checkProject(v: unknown): Project {
  const bad = (what: string): never => { throw new Error(`This mod's file is damaged (${what}). You can put an earlier version back from its backups.`); };
  if (!plain(v)) return bad('not a mod'); const p = v as unknown as Project;
  for (const k of ['id', 'name', 'author', 'version', 'uniqueId'] as const) if (typeof p[k] !== 'string' || p[k].length > 300) bad(k);
  if (typeof (p.description ??= '') !== 'string') bad('description');
  if (!/^[A-Za-z0-9_.-]+$/.test(p.uniqueId)) throw new Error('The unique ID can only use letters, numbers, dots, dashes and underscores.');
  for (const k of ['areas', 'textures', 'data'] as const) if (!plain(p[k] ??= {} as never)) bad(k);
  for (const k of ['maps', 'stamps'] as const) if (!Array.isArray(p[k] ??= [])) bad(k);
  for (const k of ['placed', 'blueprints', 'terrains'] as const) if (p[k] !== undefined && !Array.isArray(p[k])) bad(k);
  for (const k of ['monsters', 'translations', 'rewards'] as const) if (p[k] !== undefined && !plain(p[k])) bad(k);
  p.maps.forEach(assetName); Object.keys(p.textures).forEach(assetName); for (const [a, e] of Object.entries(p.data)) { assetName(a); if (!plain(e)) bad(a); }
  for (const t of p.terrains ?? []) if (!plain(t) || typeof t.id !== 'string' || typeof t.name !== 'string' || typeof t.image !== 'string' || !Number.isInteger(t.x) || !Number.isInteger(t.y)) bad('own ground');
  for (const r of Object.values(p.rewards ?? {})) if (!plain(r) || !Array.isArray(r.items) || r.items.some(i => !plain(i) || typeof i.id !== 'string')) bad('rewards');
  for (const a of Object.values(p.areas)) if (!plain(a) || typeof a.displayName !== 'string') bad('areas');
  for (const t of Object.values(p.textures)) if (!plain(t) || !(t.w > 0) || !(t.h > 0)) bad('pictures');
  for (const s of p.stamps) if (!plain(s) || typeof s.name !== 'string' || !(s.w > 0) || !(s.h > 0) || !Array.isArray(s.layers) || s.layers.some(l => !plain(l) || !Array.isArray(l.cells))) bad('kept pieces');
  for (const m of Object.values(p.monsters ?? {})) if (typeof m !== 'string') bad('enemies');
  for (const t of Object.values(p.translations ?? {})) if (!plain(t) || Object.values(t).some(v => typeof v !== 'string')) bad('translations');
  if (p.formerIds !== undefined && (!Array.isArray(p.formerIds) || p.formerIds.some(i => typeof i !== 'string'))) bad('former IDs');
  for (const t of p.placed ?? []) if (!plain(t) || typeof t.location !== 'string' || typeof t.ref !== 'string' || !Number.isInteger(t.x) || !Number.isInteger(t.y)) bad('placed things');
  for (const b of p.blueprints ?? []) if (!plain(b) || typeof b.name !== 'string' || typeof b.id !== 'string' || !goodSteps([b.when]) || !goodSteps(b.only) || !goodSteps(b.steps)) bad('blueprints');
  return p;
}
export function checkMap(v: unknown): MapDoc {
  const d = v as MapDoc, n = plain(v) && Number.isInteger(d.w) && Number.isInteger(d.h) && d.w > 0 && d.h > 0 && d.w <= 500 && d.h <= 500 ? d.w * d.h : 0;
  if (!n || !plain(d.props) || !Array.isArray(d.sheets) || !Array.isArray(d.layers) || d.layers.some(l => !plain(l) || typeof l.id !== 'string' || !Array.isArray(l.cells) || l.cells.length !== n || l.cells.some(c => !Number.isInteger(c) || c < 0) || !plain(l.anim) || !plain(l.props))) throw new Error('That map is damaged, so it was not saved.');
  return d;
}

export const loadProject = (id: string) => { const f = projectFile(id); if (!existsSync(f)) throw new Error('That mod no longer exists.'); return checkProject({ ...json<Project>(f), id }); };
const put = (p: Project) => write(projectFile(p.id), JSON.stringify(p, null, 1));
/** Raised when the same mod was changed somewhere else, such as in another tab. */
export class Conflict extends Error { constructor() { super('This mod was changed in another tab or window. Open it again to carry on from the newest version.'); } }
export const checkRev = (id: string, rev: unknown) => { if ((loadProject(id).rev ?? 0) !== Number(rev)) throw new Conflict(); };
export function saveProject(p: Project) {
  checkProject(p); const rev = existsSync(projectFile(p.id)) ? json<Project>(projectFile(p.id)).rev ?? 0 : 0; if ((p.rev ?? 0) !== rev) throw new Conflict();
  keepBase(p); autoBackup(p.id); p.rev = rev + 1; put(p); return p.rev;
}
export function newProject(name: string, author: string): Project {
  name = name.trim().slice(0, 100); author = author.trim().slice(0, 100);
  if (!slug(name) || !slug(author)) throw new Error('Give the mod a name and an author, using letters or numbers.');
  const p: Project = { id: freeId(name), name, author, version: '1.0.0', description: `${name}, made with Stardew World Editor.`, uniqueId: freeUid(`${slug(author)}.${slug(name)}`), areas: {}, maps: [], textures: {}, data: {}, stamps: [], base: stampOf('game') };
  saveProject(p); return p;
}
export function freeId(name: string) {
  const base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60).replace(/^(con|prn|aux|nul|com\d|lpt\d)$/, '$1-mod') || 'mod'; // Windows keeps those names for itself
  let id = base; for (let n = 2; existsSync(projectDir(id)); n++) id = `${base}-${n}`; return id;
}
/** The names of other projects here with the same unique ID. The game loads only one mod for each. */
export const sharers = (p: Pick<Project, 'id' | 'uniqueId'>) => folders().filter(d => d !== p.id).flatMap(d => { try { const q = json<Project>(projectFile(d)); return q.uniqueId?.toLowerCase() === p.uniqueId.toLowerCase() ? [q.name] : []; } catch { return []; } });
function freeUid(base: string) { let uid = base; for (let n = 2; sharers({ id: '', uniqueId: uid }).length; n++) uid = `${base}${n}`; return uid; }
const folders = () => existsSync(projectsDir) ? readdirSync(projectsDir).filter(d => /^[a-z0-9][a-z0-9-]*$/.test(d) && existsSync(path.join(projectsDir, d, 'project.json'))) : [];
export function listProjects() {
  return folders().map(d => {
    const saved = statSync(projectFile(d)).mtimeMs;
    try { const p = loadProject(d); return { id: d, name: p.name, author: p.author, saved }; } catch (e) { return { id: d, name: d, author: '', saved, broken: (e as Error).message }; }
  }).sort((a, b) => b.saved - a.saved);
}
/** Copies a folder piece by piece, so a project can also be copied into its own backups folder. */
const clone = (from: string, to: string, skip: string[]) => { mkdirSync(to, { recursive: true }); for (const f of readdirSync(from)) if (!skip.includes(f)) cpSync(path.join(from, f), path.join(to, f), { recursive: true, mode: constants.COPYFILE_FICLONE }); };
export function duplicate(id: string): Project {
  const p = loadProject(id), name = `${p.name} copy`, to = freeId(name); clone(projectDir(id), projectDir(to), SKIP);
  const q: Project = { ...p, id: to, name, uniqueId: freeUid(`${p.uniqueId}Copy`) }; delete q.formerIds; put(q); return q;
}
/** Moves a mod out of the list. Nothing is erased, so a mistake can be undone by hand. */
export function binProject(id: string) { const from = projectDir(id), to = path.join(projectsDir, '.deleted', `${id} ${stampNow()}`); mkdirSync(path.dirname(to), { recursive: true }); renameSync(from, to); return to; }

// --- backups ---
const stampNow = () => new Date().toISOString().replace(/[:.]/g, '-');
const backupsDir = (id: string) => path.join(projectDir(id), '.backups');
const KEEP = 20, EVERY = 20 * 60_000, SKIP = ['export', '.backups', '.restoring'];
export const listBackups = (id: string) => (existsSync(backupsDir(id)) ? readdirSync(backupsDir(id)) : []).filter(d => /^\d{4}-.*Z$/.test(d) && existsSync(path.join(backupsDir(id), d, 'project.json'))).sort().reverse().map(d => ({ id: d, time: Date.parse(d.slice(0, 24).replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z/, 'T$1:$2:$3.$4Z')) }));
export function backup(id: string) {
  const to = path.join(backupsDir(id), stampNow()); if (!existsSync(projectFile(id))) return;
  for (const d of existsSync(backupsDir(id)) ? readdirSync(backupsDir(id)) : []) if (d.endsWith('.part')) rmSync(path.join(backupsDir(id), d), { recursive: true, force: true }); // left by a copy that was cut short
  clone(projectDir(id), `${to}.part`, SKIP); renameSync(`${to}.part`, to); for (const old of listBackups(id).slice(KEEP)) rmSync(path.join(backupsDir(id), old.id), { recursive: true, force: true });
}
/** Keeps a copy of how things were before a new stretch of work. */
function autoBackup(id: string) { const last = listBackups(id)[0]; if (existsSync(projectFile(id)) && (!last || Date.now() - last.time > EVERY)) try { backup(id); } catch (e) { console.error(`Could not back up ${id}: ${(e as Error).message}`); } }
export function restore(id: string, from: string) {
  const dir = path.join(backupsDir(id), from); if (!listBackups(id).some(b => b.id === from)) throw new Error('That backup is not there any more.');
  const p = checkProject({ ...json<Project>(path.join(dir, 'project.json')), id }); let rev = 0; try { rev = json<Project>(projectFile(id)).rev ?? 0; } catch { /* the current file may be the damaged one */ }
  // copied out first, because making a new backup can push the oldest one off the list
  const next = path.join(projectDir(id), '.restoring'); rmSync(next, { recursive: true, force: true }); clone(dir, next, []); backup(id);
  for (const part of ['maps', 'textures', 'base']) { rmSync(path.join(projectDir(id), part), { recursive: true, force: true }); if (existsSync(path.join(next, part))) renameSync(path.join(next, part), path.join(projectDir(id), part)); }
  rmSync(next, { recursive: true, force: true }); p.rev = Math.max(rev, p.rev ?? 0) + 1; put(p); return p;
}
/** Everything needed to carry a project to another computer. The game's own files are left out. */
export function projectFiles(id: string): Record<string, Uint8Array> {
  const p = loadProject(id), out: Record<string, Uint8Array> = { 'project.json': Buffer.from(JSON.stringify(p, null, 1)) };
  for (const m of p.maps) out[`maps/${enc(m)}.json`] = readFileSync(mapFile(id, m)); for (const t of Object.keys(p.textures)) out[`textures/${enc(t)}.png`] = readFileSync(textureFile(id, t));
  return out;
}
export function importProject(files: Record<string, Uint8Array>): Project {
  const body = files['project.json']; if (!body) throw new Error('That zip is not a project saved from this editor. Use "Save a copy" to make one.');
  const p = checkProject(parse(Buffer.from(body).toString('utf8'))), id = freeId(p.name), put2: [string, Uint8Array][] = [];
  for (const m of p.maps) { const f = files[`maps/${enc(m)}.json`]; if (!f) throw new Error(`The map ${m} is missing from that zip.`); checkMap(parse(Buffer.from(f).toString('utf8'))); put2.push([mapFile(id, m), f]); }
  for (const t of Object.keys(p.textures)) { const f = files[`textures/${enc(t)}.png`]; if (!f) throw new Error(`The picture ${t} is missing from that zip.`); checkPng(f); put2.push([textureFile(id, t), f]); }
  p.id = id; p.rev = 0; p.base = stampOf(libOf(p)); if (hasOwnCode(p)) p.unchecked = true; else delete p.unchecked;
  try { for (const [f, b] of put2) write(f, b); saveProject(p); } catch (e) { rmSync(projectDir(id), { recursive: true, force: true }); throw e; } // the folder is new, so there is nothing of anyone's in it
  return p;
}
export function checkPng(b: Uint8Array) {
  const v = Buffer.from(b.buffer, b.byteOffset, b.byteLength), w = b.length > 33 ? v.readUInt32BE(16) : 0, h = b.length > 33 ? v.readUInt32BE(20) : 0;
  if (b.length < 34 || v.readUInt32BE(0) !== 0x89504e47 || v.readUInt32BE(4) !== 0x0d0a1a0a || v.toString('latin1', 12, 16) !== 'IHDR' || !w || !h || w > 8192 || h > 8192) throw new Error('That is not a PNG picture the editor can use.');
}

// --- the game's files, with or without the user's mods ---
export type Lib = 'game' | 'mods';
export const libOf = (p: Project): Lib => p.withMods ? 'mods' : 'game';
export function stampOf(lib: Lib): string { try { return lib === 'mods' ? json<{ stamp: string }>(path.join(modCache, 'about.json')).stamp : json<{ game: { stamp: string } }>(path.join(cache, 'index.json')).game.stamp; } catch { return ''; } }
export function libFile(lib: Lib, rel: string) { if (lib === 'mods') { const f = inside(modCache, rel); if (existsSync(f)) return f; } return inside(cache, rel); }
export function indexOf(lib: Lib) { return json<{ maps: Record<string, unknown>; textures: Record<string, { w: number; h: number }>; data: Record<string, unknown> }>(libFile(lib, 'index.json')); }

/** Every tileset the game's maps use, with the walking/water rules attached to its tiles. */
const libraries = new Map<string, Omit<Sheet, 'first'>[]>();
export function sheetLibrary(lib: Lib) {
  const key = `${lib}:${stampOf(lib)}`, hit = libraries.get(key); if (hit) return hit;
  const best = new Map<string, Omit<Sheet, 'first'>>(), index = indexOf(lib);
  for (const m of Object.keys(index.maps)) for (const { first: _, ...s } of json<MapDoc>(libFile(lib, `maps/${m}.json`)).sheets) {
    if (!index.textures[s.image] || s.image.startsWith('SMAPI/')) continue; // a mod's private pictures can't be used on other maps
    const old = best.get(s.image);
    if (!old) best.set(s.image, s);
    else { old.props = { ...s.props, ...old.props }; if (s.count > old.count) { old.count = s.count; old.columns = s.columns; } }
  }
  const list = [...best.values()].sort((a, b) => a.image.localeCompare(b.image)); libraries.clear(); libraries.set(key, list); return list;
}

export const png = (f: string): Pixels => { const p = PNG.sync.read(readFileSync(f)); return { width: p.width, height: p.height, data: p.data }; };
const encode = (px: Pixels) => PNG.sync.write(Object.assign(new PNG({ width: px.width, height: px.height }), { data: Buffer.from(px.data) }));
const original = (p: Project, kind: 'maps' | 'data' | 'textures', asset: string) => { const f = libFile(libOf(p), `${kind}/${norm(asset)}${kind === 'textures' ? '.png' : '.json'}`); return existsSync(f) ? f : null; };
export function exportSource(p: Project): ExportSource {
  if (p.withMods && !stampOf('mods')) throw new Error('This mod is built on top of your other mods, but the editor has no copy of them. Read them again under "Game and mods".');
  const docs = new Map<string, MapDoc>(), index = indexOf(libOf(p)) as { mods?: { id: string; name: string }[] };
  return {
    map: a => docs.get(a) ?? docs.set(a, checkMap(json(mapFile(p.id, a)))).get(a)!,
    originalMap: a => { const f = original(p, 'maps', a); return f ? json<MapDoc>(f) : null; },
    originalData: a => { const f = original(p, 'data', a); return f ? byId(json(f)) : null; },
    texture: a => png(textureFile(p.id, a)),
    originalTexture: a => { const f = original(p, 'textures', a); return f ? png(f) : null; },
    textureSize: a => { const t = p.textures[a]; if (t) return t; const f = original(p, 'textures', a); if (!f) throw new Error(`The picture "${a}" is used on a map, but it isn't in the game or your mod.`); const x = png(f); return { w: x.width, h: x.height }; },
    encodePng: encode, mods: index.mods ?? [], modded: (kind, a) => !!p.withMods && existsSync(inside(modCache, `${kind}/${norm(a)}${kind === 'textures' ? '.png' : '.json'}`)), inGame: (kind, a) => existsSync(inside(cache, `${kind}/${norm(a)}${kind === 'textures' ? '.png' : '.json'}`)),
  };
}

/** Saves the originals a project was changed from, so the changes can follow a game update later. */
function keepBase(p: Project) {
  const keep = (kind: 'maps' | 'textures' | 'data', assets: string[]) => {
    const dir = path.join(projectDir(p.id), 'base', kind);
    for (const a of assets) { const to = baseFile(p.id, kind, a); if (existsSync(to)) continue; const from = original(p, kind, a); if (from) write(to, readFileSync(from)); }
    if (existsSync(dir)) { const wanted = new Set(assets.map(a => path.basename(baseFile(p.id, kind, a)))); for (const f of readdirSync(dir)) if (!wanted.has(f)) rmSync(path.join(dir, f), { force: true }); }
  };
  keep('maps', p.maps.filter(a => !isNewMap(a))); keep('textures', Object.keys(p.textures).filter(a => !p.textures[a].isNew)); keep('data', Object.keys(p.data));
  p.base ??= stampOf(libOf(p));
}
/** Opens a project, first bringing it up to date if the game or the chosen mods have changed since it was last saved. */
export function openProject(id: string): { project: Project; notes: string[] } {
  const p = loadProject(id), now = stampOf(libOf(p)), notes: string[] = [];
  if (p.withMods && !now) return { project: p, notes: ['This mod is built on top of your other mods, but the editor has no copy of them. Read them again under "Game and mods".'] };
  if (!p.base || p.base === now) return { project: p, notes };
  backup(id); const was = (kind: 'maps' | 'textures' | 'data', a: string) => { const f = baseFile(id, kind, a); return existsSync(f) ? f : null; };
  for (const a of p.maps) {
    const from = was('maps', a), to = original(p, 'maps', a); if (isNewMap(a) || !from || !to) continue;
    const merged = mergeMap(json(from), checkMap(json(mapFile(id, a))), json(to)); if (merged) write(mapFile(id, a), JSON.stringify(merged)); else notes.push(`${a.slice(5)} is a different size now, so your version of it was kept as it was. Check it on the map.`);
  }
  for (const [a, t] of Object.entries(p.textures)) { const from = was('textures', a), to = original(p, 'textures', a); if (t.isNew || !from || !to) continue; const px = mergeArt(png(from), png(textureFile(id, a)), png(to)); write(textureFile(id, a), encode(px)); t.w = px.width; t.h = px.height; }
  for (const [a, entries] of Object.entries(p.data)) { const f = was('data', a), to = original(p, 'data', a); if (!f || !to) continue; const old = byId(json(f)), fresh = byId(json(to)); for (const [k, v] of Object.entries(entries)) { const m = mergeValue(old[k], v, fresh[k]); if (m !== undefined) entries[k] = m; } }
  rmSync(path.join(projectDir(id), 'base'), { recursive: true, force: true }); p.base = now; notes.unshift('The game or your mods have changed since you last worked on this, so your changes were moved onto the new version. The old version is in Backups.');
  saveProject(p); return { project: p, notes };
}

const LIST = '.world-editor-files.json';
const madeHere = (dir: string, ids: string[]) => { try { return existsSync(path.join(dir, LIST)) && ids.includes(json<{ UniqueID: string }>(path.join(dir, 'manifest.json')).UniqueID); } catch { return false; } };
/** Takes away a mod folder this project made earlier and no longer needs. Anything else in it is left alone. */
export function removeMod(dir: string, ...ids: string[]) {
  if (!madeHere(dir, ids)) return;
  for (const f of [...json<string[]>(path.join(dir, LIST)), LIST]) rmSync(inside(dir, f), { force: true });
  prune(dir);
}
/** Takes away what this project made in a folder under a name it no longer has. The game refuses two mods with one ID. */
export function removeOld(base: string, keep: string[], ids: string[]) { if (existsSync(base)) for (const d of readdirSync(base, { withFileTypes: true })) if (d.isDirectory() && /^\[(CP|SMAPI)\] /.test(d.name) && !keep.includes(d.name)) removeMod(path.join(base, d.name), ...ids); }
/** Removes folders that are now empty. */
function prune(dir: string) { for (const d of readdirSync(dir, { withFileTypes: true })) if (d.isDirectory()) prune(path.join(dir, d.name)); if (!readdirSync(dir).length) rmdirSync(dir); }
/** Stops before a folder that somebody else made would be written to. */
export function checkFree(dir: string, ids: string[]) { if (existsSync(dir) && readdirSync(dir).length && !madeHere(dir, ids)) throw new Error(`"${path.basename(dir)}" already exists there and wasn't made by this project, so it was left alone. Rename your mod and try again.`); }
/** Writes a mod folder, replacing only files this editor wrote there before. */
export function writeMod(dir: string, ids: string | string[], files: Record<string, string | Uint8Array>) {
  if (existsSync(dir) && readdirSync(dir).length) {
    checkFree(dir, [ids].flat());
    for (const f of json<string[]>(path.join(dir, LIST))) if (!(f in files)) rmSync(inside(dir, f), { force: true });
  }
  for (const [f, body] of Object.entries(files)) write(inside(dir, f), body);
  write(path.join(dir, LIST), JSON.stringify(Object.keys(files)));
}
