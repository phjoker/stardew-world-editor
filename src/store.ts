// One shared store for the open project, the game's assets, saving and undo.
import { useSyncExternalStore } from 'react';
import type { Json, JsonObject, MapDoc, Placed, Project, Sheet } from '../shared/model.ts';
import { byId, MOD, isNewMap, norm, same } from '../shared/model.ts';
import { MONSTERS, TINTS } from '../shared/monsters.ts';

export type Season = 'spring' | 'summer' | 'fall' | 'winter';
export type View = 'world' | 'art' | 'data' | 'people' | 'blueprints' | 'scenes' | 'quests' | 'festivals';
export interface Field { name: string; type: string; optional: boolean; doc: string | null; default: Json }
export interface Index { textures: Record<string, { w: number; h: number }>; maps: Record<string, { w: number; h: number }>; data: Record<string, { kind: 'dict' | 'list'; type: string; count: number }>; mods?: { id: string; name: string }[] }
export interface Run { mode: 'play' | 'snapshot'; project?: string; state: 'starting' | 'ready' | 'ended' | 'failed'; error?: string; problems: string[]; skipped: { name: string; why: string }[]; log: string[]; progress: string }
export interface Status { game: { version: string; build: number } | null; smapi: string; contentPatcher: string; dotnet: boolean; notes: string[]; canPlay: boolean; folders: { path: string; name: string; mods: { id: string; name: string; version: string }[] }[]; snapshot: { from: string; made: number; mods: { id: string; name: string; version: string; author: string }[]; skipped: { name: string; why: string }[]; stale: boolean } | null; run: Run | null }
export interface Pick { text: string; done: (location: string, x: number, y: number) => void; skip?: () => void; back?: View; /** Blocked tiles are fine too. */ solid?: boolean; avoid?: { x: number; y: number } }

let version = 0;
const listeners = new Set<() => void>();
export const notify = () => { version++; listeners.forEach(f => f()); };
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const useStore = () => { useSyncExternalStore(subscribe, () => version); return S; };
/** Re-draws only when a picture or the season changes, so small previews stay out of the way while typing. */
export const useLook = () => useSyncExternalStore(subscribe, () => `${imageVersion} ${S.season}`);
export const storeVersion = () => version;
let waiting = 0;
/** Tells the page about several quick changes at once, such as pictures arriving. */
const notifySoon = () => { waiting ||= window.setTimeout(() => { waiting = 0; notify(); }, 30); };

export async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response; try { r = await fetch(path, init); } catch { throw new Error("The editor's server isn't answering. Start it again with npm start; your work here is kept until then."); }
  const b = await r.json().catch(() => ({ error: 'The answer was not understood.' }));
  if (!r.ok) throw Object.assign(new Error(b.error ?? 'Something went wrong'), { code: r.status });
  return b as T;
}
export const post = <T>(path: string, body: unknown = {}) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const S = {
  index: null as unknown as Index,
  schema: {} as Record<string, { doc?: string; fields?: Field[]; enum?: string[] }>,
  sheets: [] as Omit<Sheet, 'first'>[],
  /** Which copy of the game's files is being shown: the plain game, or the game with the user's mods. */
  lib: 'game' as 'game' | 'mods', stamp: '',
  status: null as Status | null, run: null as Run | null,
  project: null as Project | null, notes: [] as string[],
  view: 'world' as View,
  season: 'spring' as Season,
  mapAsset: 'Maps/Town',
  art: { asset: 'Maps/springobjects', focus: null as null | { x: number; y: number; w: number; h: number } },
  dataAsset: 'Data/Objects', dataKey: '24' as string | null,
  person: 'Abigail',
  blueprint: null as string | null,
  scene: null as null | { place: string; key: string },
  quest: null as string | null, festival: null as string | null,
  pick: null as Pick | null,
  save: 'saved' as 'saved' | 'saving' | 'error', saveError: '', /** The mod was changed in another tab. */ conflict: false,
  toast: '' as string,
  ask: null as null | { title: string; body?: string; value?: string; ok: string; danger?: boolean; done: (v: string | null) => void },
};

const lib = (path: string) => `/lib/${S.lib}/${S.stamp}/${path}`;
const COMMON = ['Data/Objects', 'Data/Characters', 'Data/Locations', 'Data/BigCraftables', 'Data/Weapons', 'Data/Furniture', 'Data/hats', 'Data/Boots', 'Data/Shirts', 'Data/Tools', 'Data/Monsters', 'Data/Quests', 'Strings/Objects', 'Strings/BigCraftables', 'Strings/Weapons', 'Strings/Furniture', 'Strings/NPCNames', 'Strings/StringsFromCSFiles', 'Strings/Locations', 'Strings/Tools', 'Strings/Shirts', 'Strings/1_6_Strings'];
async function openLibrary(which: 'game' | 'mods', stamp: string) {
  if (S.lib === which && S.stamp === stamp && S.index) return;
  const at = `/lib/${which}/${stamp}/`, [index, schema, sheets] = await Promise.all([call<Index>(at + 'index.json'), call<typeof S.schema>(at + 'schema.json'), call<typeof S.sheets>(`/api/sheets?lib=${which}`)]);
  data.clear(); pending.clear(); era++; Object.assign(S, { index, schema, sheets, lib: which, stamp }); await Promise.all(COMMON.map(a => S.index?.data[a] ? fetchData(a) : undefined));
}
export async function readStatus() { S.status = await call<Status>('/api/status'); S.run = S.status.run; watchRun(); notify(); return S.status; }
let watching = 0;
/** Follows a test game or a read of the user's mods until it ends. */
export function watchRun() {
  if (watching || !S.run || !/starting|ready/.test(S.run.state)) return;
  watching = window.setTimeout(async () => { try { const was = S.run?.state, now = await call<Run | null>('/api/run'); if (JSON.stringify(now) !== JSON.stringify(S.run)) { S.run = now; notify(); } if (now && was !== now.state && /ended|failed/.test(now.state)) void readStatus().catch(() => {}); } catch { /* the server may be restarting */ } watching = 0; watchRun(); }, 1000);
}
export async function openProject(id: string) {
  await flush(); const o = await call<{ project: Project; notes: string[]; lib: 'game' | 'mods'; stamp: string }>(`/api/projects/${id}`);
  await openLibrary(o.lib, o.stamp); show(o.project, o.notes); S.view = 'world'; S.mapAsset = 'Maps/Town'; notify();
}
/** Puts a freshly read project on screen, forgetting everything held for the one before. */
function show(p: Project, notes: string[]) {
  clearTimeout(timer); dirty.project = false; dirty.maps.clear(); dirty.textures.clear(); maps.clear(); images.clear(); history.clear(); imageVersion++;
  Object.assign(S, { project: p, notes, save: 'saved', saveError: '', conflict: false, blueprint: null, scene: null, quest: null, festival: null, pick: null }); localStorage.setItem('project', p.id);
}
/** Reads the open project again, for example after a backup was put back. Unsaved changes are dropped. */
export async function reopen() {
  const id = S.project!.id, view = S.view, map = S.mapAsset; if (running) await running.catch(() => {}); clearTimeout(timer); const o = await call<{ project: Project; notes: string[]; lib: 'game' | 'mods'; stamp: string }>(`/api/projects/${id}`);
  await openLibrary(o.lib, o.stamp); show(o.project, o.notes); S.view = view; S.mapAsset = S.index.maps[map] || o.project.maps.includes(map) ? map : 'Maps/Town'; notify();
}
export async function closeProject() { await flush(); S.project = null; localStorage.removeItem('project'); notify(); }
let toastTimer = 0;
export function toast(text: string) { S.toast = text; clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { S.toast = ''; notify(); }, 5000); notify(); }

/** Shows a question in the editor's own dialog. Resolves to null if cancelled. */
export const ask = (q: { title: string; body?: string; value?: string; ok: string; danger?: boolean }) => new Promise<string | null>(res => { S.ask = { ...q, done: v => { S.ask = null; notify(); res(v); } }; notify(); });

// --- saving ---
const dirty = { project: false, maps: new Set<string>(), textures: new Set<string>() };
let timer = 0, running: Promise<void> | null = null, misses = 0;
export const unsaved = () => dirty.project || dirty.maps.size > 0 || dirty.textures.size > 0;
export function touch(what: { map?: string; texture?: string } = {}) {
  dirty.project = true;
  if (what.map) dirty.maps.add(what.map);
  if (what.texture) dirty.textures.add(what.texture);
  S.save = 'saving'; clearTimeout(timer); timer = window.setTimeout(() => void flush().catch(() => {}), 700); notify();
}
export async function flush(): Promise<void> {
  clearTimeout(timer);
  while (running) await running.catch(() => {});
  if (!S.project || !unsaved()) return;
  if (S.conflict) throw new Error(S.saveError);
  const p = S.project, rev = p.rev ?? 0, m = [...dirty.maps].filter(a => p.maps.includes(a) && maps.has(a)), t = [...dirty.textures].filter(a => p.textures[a] && images.get(a) instanceof HTMLCanvasElement);
  dirty.project = false; dirty.maps.clear(); dirty.textures.clear();
  running = (async () => {
    try {
      const body = JSON.stringify(p), at = (kind: string, a: string) => `/api/projects/${p.id}/${kind}/${encodeURIComponent(a)}?rev=${rev}`;
      // maps and art first, so the project file never points at something that isn't there
      await Promise.all([
        ...m.map(a => call(at('maps', a), { method: 'PUT', body: JSON.stringify(maps.get(a)) })),
        ...t.map(async a => call(at('textures', a), { method: 'PUT', body: await toPng(images.get(a) as HTMLCanvasElement) })),
      ]);
      p.rev = (await call<{ rev: number }>(`/api/projects/${p.id}`, { method: 'PUT', body })).rev;
      S.save = unsaved() ? 'saving' : 'saved'; S.saveError = ''; misses = 0;
    } catch (e) {
      dirty.project = true; m.forEach(a => dirty.maps.add(a)); t.forEach(a => dirty.textures.add(a));
      S.save = 'error'; S.saveError = (e as Error).message; S.conflict = (e as { code?: number }).code === 409;
      if (!S.conflict) { clearTimeout(timer); timer = window.setTimeout(() => void flush().catch(() => {}), Math.min(60, 5 * 2 ** misses++) * 1000); } // the server may only be restarting
      throw e;
    } finally { running = null; notify(); }
  })();
  await running;
}
const toPng = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Could not save picture')), 'image/png'));

// --- undo, kept separately for each map, picture and the data tables ---
interface Step { undo(): void; redo(): void }
const history = new Map<string, { done: Step[]; undone: Step[] }>();
const ctx = (id: string) => history.get(id) ?? history.set(id, { done: [], undone: [] }).get(id)!;
export const context = () => S.view === 'world' ? `map:${S.mapAsset}` : S.view === 'art' ? `art:${S.art.asset}` : S.view === 'blueprints' ? 'blueprints' : S.view === 'scenes' ? 'scenes' : 'data';
let batch: Step[] | null = null;
/** Makes several changes count as one for Undo. */
export function together(id: string, change: () => void) {
  if (batch) return change(); const mine: Step[] = batch = []; try { change(); } finally { batch = null; }
  if (mine.length) record(id, { undo: () => { for (const s of mine.toReversed()) s.undo(); }, redo: () => mine.forEach(s => s.redo()) });
}
export function record(id: string, step: Step) { if (batch) { batch.push(step); return; } const h = ctx(id); h.done.push(step); if (h.done.length > 200) h.done.shift(); h.undone = []; }
export function undo() { const h = ctx(context()), s = h.done.pop(); if (s) { s.undo(); h.undone.push(s); notify(); } }
export function redo() { const h = ctx(context()), s = h.undone.pop(); if (s) { s.redo(); h.done.push(s); notify(); } }
export const canUndo = () => !!history.get(context())?.done.length;
export const canRedo = () => !!history.get(context())?.undone.length;

// --- pictures ---
const images = new Map<string, HTMLCanvasElement | 'loading' | 'missing'>(), failed = new Map<string, number>();
/** Seconds to wait before asking again for something that didn't load. The server may only be restarting. */
const pause = (tries: number) => Math.min(60, 3 * 2 ** tries) * 1000;
export let imageVersion = 0;
export const bumpImages = () => { imageVersion++; };
export function newCanvas(w: number, h: number) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
export const textureExists = (asset: string) => !!S.project?.textures[asset] || !!S.index.textures[asset];
/** A name for a new picture that nothing else has. Capital letters don't count, because they don't in the game or on Windows and macOS. */
export function freeTexture(base: string) { const has = new Set([...Object.keys(S.project!.textures), ...Object.keys(S.index.textures)].map(t => t.toLowerCase())); let name = base; for (let n = 2; has.has(name.toLowerCase()); n++) name = base + n; return name; }
/** Whether this mod already has something with that ID, whatever its capital letters. */
export const idTaken = (asset: string, id: string) => keys(asset).some(k => k.toLowerCase() === id.toLowerCase());
export const textureSize = (asset: string) => S.project?.textures[asset] ?? S.index.textures[asset];
const imageUrl = (asset: string) => S.project?.textures[asset] ? `/api/projects/${S.project.id}/textures/${encodeURIComponent(asset)}` : lib(`textures/${asset.split('/').map(encodeURIComponent).join('/')}.png`);
export const readImage = (url: string) => new Promise<HTMLCanvasElement>((ok, no) => { const i = new Image(); i.onload = () => { const c = newCanvas(i.width, i.height); c.getContext('2d', { willReadFrequently: true })!.drawImage(i, 0, 0); ok(c); }; i.onerror = () => no(new Error('That picture could not be opened.')); i.src = url; });
/** The picture itself, waiting for it if it isn't here yet. `original` gives the game's own, even when the mod changes it. */
export const wholeImage = async (asset: string, original = false) => original ? readImage(lib(`textures/${asset.split('/').map(encodeURIComponent).join('/')}.png`)) : getImage(asset) ?? readImage(imageUrl(asset));
export function getImage(assetName: string): HTMLCanvasElement | null {
  const asset = norm(assetName), hit = images.get(asset);
  if (!hit && asset.includes('#')) { // "picture#colour" is the picture tinted that colour
    const [from, colour] = asset.split('#'), src = getImage(from); if (!src) return null;
    const c = newCanvas(src.width, src.height), g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(src, 0, 0); g.globalCompositeOperation = 'multiply'; g.fillStyle = '#' + colour; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'destination-in'; g.drawImage(src, 0, 0); images.set(asset, c); return c;
  }
  if (hit) return typeof hit === 'string' ? null : hit;
  if (!textureExists(asset)) return null;
  images.set(asset, 'loading');
  const img = new Image();
  img.onload = () => { if (images.get(asset) !== 'loading') return; const c = newCanvas(img.width, img.height); c.getContext('2d', { willReadFrequently: true })!.drawImage(img, 0, 0); images.set(asset, c); failed.delete(asset); imageVersion++; notifySoon(); };
  img.onerror = () => { if (images.get(asset) !== 'loading') return; images.set(asset, 'missing'); const n = failed.get(asset) ?? 0; failed.set(asset, n + 1); window.setTimeout(() => { if (images.get(asset) === 'missing') { images.delete(asset); imageVersion++; notifySoon(); } }, pause(n)); };
  img.src = imageUrl(asset);
  return null;
}
/** The same tileset as it looks in another season. */
export function seasonal(image: string) {
  const m = /^(.*\/|)(spring|summer|fall|winter)(_.*)$/.exec(image);
  if (!m) return image;
  const other = m[1] + S.season + m[3];
  return textureExists(other) ? other : image;
}
export function addTexture(asset: string, c: HTMLCanvasElement, copied = false) {
  images.set(asset, c); S.project!.textures[asset] = { w: c.width, h: c.height, isNew: !S.index.textures[asset], ...(copied ? { copied } : {}) }; imageVersion++; touch({ texture: asset });
}
export function markPainted(asset: string) {
  const c = images.get(asset) as HTMLCanvasElement;
  S.project!.textures[asset] = { w: c.width, h: c.height, isNew: !S.index.textures[asset] }; imageVersion++; touch({ texture: asset });
}
export function replaceImage(asset: string, c: HTMLCanvasElement) { images.set(asset, c); }
/** Takes a new picture out of the mod, with undo. */
export function dropTexture(asset: string, id = 'data') {
  const p = S.project!, info = p.textures[asset], c = images.get(asset); if (!info) return;
  const off = () => { delete p.textures[asset]; images.delete(asset); imageVersion++; touch(); }, back = () => { p.textures[asset] = info; if (c instanceof HTMLCanvasElement) { images.set(asset, c); touch({ texture: asset }); } else touch(); imageVersion++; };
  off(); record(id, { undo: back, redo: off });
}
export function revertTexture(asset: string) { delete S.project!.textures[asset]; images.delete(asset); history.delete(`art:${asset}`); imageVersion++; touch(); }

// --- maps ---
const maps = new Map<string, MapDoc>(), loading = new Set<string>();
export function getMap(asset: string): MapDoc | null {
  const hit = maps.get(asset); if (hit) return hit;
  if (!loading.has(asset)) { loading.add(asset); void loadMap(asset).then(() => loading.delete(asset), e => { toast(e.message); window.setTimeout(() => { loading.delete(asset); notifySoon(); }, 3000); }); }
  return null;
}
export async function loadMap(asset: string): Promise<MapDoc> {
  const hit = maps.get(asset); if (hit) return hit;
  const p = S.project!, d = await call<MapDoc>(p.maps.includes(asset) ? `/api/projects/${p.id}/maps/${encodeURIComponent(asset)}` : lib(`maps/${asset.split('/').map(encodeURIComponent).join('/')}.json`));
  if (S.project === p && !maps.has(asset)) { maps.set(asset, d); notify(); }
  return maps.get(asset) ?? d;
}
export const originalMap = (asset: string) => call<MapDoc>(lib(`maps/${asset.split('/').map(encodeURIComponent).join('/')}.json`));
export function setMap(asset: string, d: MapDoc) { maps.set(asset, d); markMap(asset); }
export function markMap(asset: string) { const p = S.project!; if (!p.maps.includes(asset)) p.maps.push(asset); touch({ map: asset }); }
export function revertMap(asset: string) { S.project!.maps = S.project!.maps.filter(m => m !== asset); maps.delete(asset); history.delete(`map:${asset}`); touch(); }

let named = { from: null as unknown, by: new Map<string, string>() };
/** Game locations and map files have different names, for example IslandSouth uses Maps/Island_S. */
export function locationOf(asset: string): string {
  if (isNewMap(asset)) return asset.slice(5);
  const all = S_data('Data/Locations'); if (all && named.from !== all) { named = { from: all, by: new Map() }; for (const [k, v] of Object.entries(all)) { const m = norm(((v as JsonObject)?.CreateOnLoad as JsonObject)?.MapPath as string ?? ''); if (m && !named.by.has(m)) named.by.set(m, k); } }
  const hit = named.by.get(asset); if (hit) return hit;
  return asset.startsWith('Maps/Farm_') ? 'Farm' : asset.slice(5);
}
export function mapOf(location: string): string | null {
  if (location.startsWith(`${MOD}_`)) return `Maps/${location}`;
  const e = S_data('Data/Locations')?.[location] as JsonObject | undefined, path = (e?.CreateOnLoad as JsonObject)?.MapPath as string | undefined;
  if (path) return norm(path);
  return S.index.maps[`Maps/${location}`] ? `Maps/${location}` : null;
}
export function mapTitle(asset: string) {
  if (isNewMap(asset)) return S.project?.areas[asset.slice(`Maps/${MOD}_`.length)]?.displayName ?? asset;
  return asset.replace('Maps/', '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
}

// --- game data ---
const data = new Map<string, Record<string, Json>>();
const pending = new Map<string, Promise<void>>(); let era = 0; // grows when another project's data takes the place of this one's
const fetchData = (asset: string) => { const now = era; return call<Record<string, Json>>(lib(`data/${asset.split('/').map(encodeURIComponent).join('/')}.json`)).then(d => { if (now === era) { data.set(asset, byId(d)); notifySoon(); } }); };
/** Keeps asking until the data is here or no longer wanted, so nothing stays empty after a hiccup. */
const keepAsking = (asset: string, tries = 0): Promise<void> => { const now = era; return fetchData(asset).catch(() => new Promise<void>(r => { window.setTimeout(r, pause(tries)); }).then(() => now === era ? keepAsking(asset, tries + 1) : undefined)); };
export function loadData(asset: string): Promise<void> {
  if (data.has(asset) || !S.index?.data[asset]) return Promise.resolve();
  return pending.get(asset) ?? pending.set(asset, keepAsking(asset)).get(asset)!;
}
const S_data = (asset: string) => data.get(asset);
export function original(asset: string): Record<string, Json> | null { if (!data.has(asset)) void loadData(asset); return data.get(asset) ?? null; }
export function entry(asset: string, key: string): Json | undefined {
  const mine = S.project?.data[asset];
  return mine && key in mine ? mine[key] ?? undefined : original(asset)?.[key];
}
export function keys(asset: string): string[] {
  const mine = S.project?.data[asset] ?? {}, base = Object.keys(original(asset) ?? {});
  return [...Object.keys(mine).filter(k => mine[k] !== null && !(k in (data.get(asset) ?? {}))), ...base.filter(k => mine[k] !== null)];
}
let typed: { asset: string; key: string; step: Step; time: number } | null = null;
/** Changes an entry (undefined puts the original back, null removes it), with undo. */
export function setEntry(asset: string, key: string, value: Json | undefined, id = 'data') {
  const p = S.project!, had = !!p.data[asset] && key in p.data[asset], before = p.data[asset]?.[key];
  const put = (v: Json | undefined) => {
    const orig = data.get(asset)?.[key];
    if (v === undefined || (orig !== undefined && same(orig, v)) || (orig === undefined && v === null)) { if (p.data[asset]) { delete p.data[asset][key]; if (!Object.keys(p.data[asset]).length) delete p.data[asset]; } }
    else (p.data[asset] ??= {})[key] = v;
    touch();
  };
  put(value);
  // typing in one box is one change, not one for every letter
  const now = Date.now(), h = history.get(id); if (!batch && typed && typed.asset === asset && typed.key === key && now - typed.time < 700 && h?.done.at(-1) === typed.step) { typed.time = now; typed.step.redo = () => put(value); h.undone = []; return; }
  const step: Step = { undo: () => put(had ? before : undefined), redo: () => put(value) }; record(id, step); typed = batch ? null : { asset, key, step, time: now };
}
/** Swaps one of the project's own lists for a new version, with undo. */
export function setList<K extends 'placed' | 'blueprints' | 'monsters' | 'terrains' | 'rewards' | 'translations'>(key: K, value: Project[K], id: string) {
  const p = S.project!, before = p[key], put = (v: Project[K]) => { p[key] = v; touch(); };
  put(value); record(id, { undo: () => put(before), redo: () => put(value) });
}
export const setPlaced = (list: Placed[]) => setList('placed', list, `map:${S.mapAsset}`);
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
export const changed = (asset: string, key?: string) => key === undefined ? !!S.project?.data[asset] : !!S.project?.data[asset] && key in S.project.data[asset];

/** Turns "[LocalizedText Strings\\Objects:Parsnip_Name]" into "Parsnip". */
export function text(v: Json | undefined): string {
  if (typeof v !== 'string') return v == null ? '' : String(v);
  return v.replace(/\[LocalizedText ([^\]\s]+):([^\]\s]+)[^\]]*\]/g, (_, a: string, k: string) => (entry(norm(a), k) as string) ?? k).replace(/\\n/g, '\n');
}
export const spaced = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
export const pretty = (id: string) => id.replaceAll(`${MOD}_`, '').replaceAll(`${MOD}/`, '');
export function label(asset: string, key: string): string {
  const e = entry(asset, key);
  if (asset === 'Data/Fish' && entry('Data/Objects', key)) return label('Data/Objects', key);
  if (typeof e === 'string' && asset === 'Data/mail') return e.split('[#]')[1]?.trim() || pretty(key);
  if (typeof e === 'string') { const at = ({ 'Data/Monsters': 14, 'Data/Furniture': 7, 'Data/Quests': 1, 'Data/CookingRecipes': 4, 'Data/CraftingRecipes': 5, 'Data/hats': 5, 'Data/Boots': 6 } as Record<string, number>)[asset], n = at !== undefined && text(e.split('/')[at]); if (n) return n; }
  if (e && typeof e === 'object' && !Array.isArray(e)) {
    if (asset === 'Data/Crops') { const s = entry('Data/Objects', (e.HarvestItemId as string) ?? ''); return s ? text((s as JsonObject).DisplayName) : pretty(key); }
    const n = e.DisplayName ?? e.Name; if (typeof n === 'string' && n) return text(n);
  }
  return pretty(key);
}
export interface Icon { texture: string; x: number; y: number; w: number; h: number }
export function icon(asset: string, key: string): Icon | null {
  const e = entry(asset, key) as JsonObject | string | undefined;
  const at = (texture: string, i: number, w: number, h: number): Icon | null => { const s = textureSize(norm(texture)); if (!s) return null; const c = Math.max(1, Math.floor(s.w / w)); return { texture: norm(texture), x: (i % c) * w, y: Math.floor(i / c) * h, w, h }; };
  if (!e) return null;
  if (typeof e === 'string') {
    const f = e.split('/');
    if (asset === 'Data/Fish' ) return icon('Data/Objects', key);
    if (asset === 'Data/CookingRecipes' || asset === 'Data/CraftingRecipes') return icon(asset.includes('Crafting') && f[3] === 'true' ? 'Data/BigCraftables' : 'Data/Objects', f[2].split(' ')[0]);
    if (asset === 'Data/hats') { const t = norm(f[7] || 'Characters/Farmer/hats'), s = textureSize(t), i = +(f[6] || key); if (!s || !Number.isFinite(i)) return null; const c = Math.max(1, Math.floor(s.w / 20)); return { texture: t, x: i % c * 20, y: Math.floor(i / c) * 80, w: 20, h: 20 }; }
    if (asset === 'Data/Boots') return at(f[9] || 'Maps/springobjects', +(f[8] || key) || 0, 16, 16);
    if (asset === 'Data/Monsters') { const m = MONSTERS[S.project?.monsters?.[key] ?? key], own = `Characters/Monsters/${key}`; const i = at(textureExists(own) ? own : 'Characters/Monsters/Green Slime', 0, m?.w ?? 16, m?.h ?? 24); return i && TINTS[key] ? { ...i, texture: `${i.texture}#${TINTS[key].slice(1)}` } : i; }
    if (asset === 'Data/Furniture') {
      const usual: Record<string, [number, number]> = { chair: [1, 2], bench: [2, 2], couch: [3, 2], armchair: [2, 2], dresser: [2, 2], 'long table': [5, 3], painting: [2, 2], lamp: [1, 3], decor: [1, 2], bookcase: [2, 3], table: [2, 3], rug: [3, 2], window: [1, 2], fireplace: [2, 5], torch: [1, 2], sconce: [1, 2] };
      const [w, h] = f[2] && f[2] !== '-1' ? f[2].split(' ').map(Number) : usual[f[1]] ?? [2, 2], t = norm(f[9] || 'TileSheets/furniture'), s = textureSize(t); if (!s) return null;
      const i = f[8] ? +f[8] : +key || 0, c = Math.floor(s.w / 16); return { texture: t, x: (i % c) * 16, y: Math.floor(i / c) * 16, w: w * 16, h: h * 16 };
    }
    return null;
  }
  const i = (e.SpriteIndex as number) ?? 0, t = e.Texture as string | null;
  switch (asset) {
    case 'Data/Objects': return at(t ?? 'Maps/springobjects', i, 16, 16);
    case 'Data/BigCraftables': return at(t ?? 'TileSheets/Craftables', i, 16, 32);
    case 'Data/Weapons': return at(t ?? 'TileSheets/weapons', i, 16, 16);
    case 'Data/Shirts': { const x = norm(t ?? 'Characters/Farmer/shirts'), s2 = textureSize(x), half = (s2?.w ?? 0) / 2; return half ? { texture: x, x: i * 8 % half, y: Math.floor(i * 8 / half) * 32, w: 8, h: 8 } : null; }
    case 'Data/Tools': return at(t ?? 'TileSheets/tools', (e.MenuSpriteIndex as number) >= 0 ? e.MenuSpriteIndex as number : i, 16, 16);
    case 'Data/Crops': return icon('Data/Objects', e.HarvestItemId as string);
    case 'Data/FarmAnimals': return at((t ?? `Animals/${key}`), 0, (e.SpriteWidth as number) ?? 16, (e.SpriteHeight as number) ?? 16);
    case 'Data/Characters': return at(`Characters/${(e.TextureName as string) ?? key}`, 0, ((e.Size as JsonObject)?.X as number) ?? 16, ((e.Size as JsonObject)?.Y as number) ?? 32);
    case 'Data/Buildings': { const s = t && textureSize(norm(t)); return s ? { texture: norm(t!), x: 0, y: 0, w: s.w, h: s.h } : null; }
    case 'Data/Machines': return key.startsWith('(BC)') ? icon('Data/BigCraftables', key.slice(4)) : icon('Data/Objects', key.slice(3));
  }
  return null;
}
/** The tables that hold things a player can carry, and the letters the game puts before their IDs. */
export const ITEM_TABLES = [['O', 'Data/Objects'], ['BC', 'Data/BigCraftables'], ['W', 'Data/Weapons'], ['F', 'Data/Furniture'], ['H', 'Data/hats'], ['B', 'Data/Boots'], ['S', 'Data/Shirts'], ['T', 'Data/Tools']] as const;
export function itemInfo(id: string): { name: string; icon: Icon | null } | null {
  const m = /^\((O|BC|W|F|H|B|S|T)\)(.+)$/.exec(id), asset = Object.fromEntries(ITEM_TABLES)[m?.[1] ?? 'O'], key = m ? m[2] : id;
  return entry(asset, key) ? { name: label(asset, key), icon: icon(asset, key) } : null;
}
