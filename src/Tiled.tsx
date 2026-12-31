import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapDoc, Sheet } from '../shared/model.ts';
import { MOD, isNewMap, slug } from '../shared/model.ts';
import type { Picture } from '../shared/tiled.ts';
import { dirOf, joinPath, ownIds, readTiled, settle, sheetsInUse } from '../shared/tiled.ts';
import { blocked } from './mapengine.ts';
import { S, addTexture, flush, freeTexture, getMap, mapTitle, newCanvas, notify, readImage, record, setMap, toast, useStore, wholeImage } from './store.ts';
import { Dialog } from './ui.tsx';

export const saveForTiled = (asset: string) => void flush().then(() => { location.href = `/api/projects/${S.project!.id}/tiled/${encodeURIComponent(asset)}`; }).catch(e => toast((e as Error).message));

const base = (f: string) => f.split('/').pop()!, bare = (f: string) => base(f).replace(/\.[^.]+$/, '');
const pixels = (c: HTMLCanvasElement) => new Uint32Array(c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data.buffer);
function samePicture(a: HTMLCanvasElement, b: HTMLCanvasElement) { if (a.width !== b.width || a.height !== b.height) return false; const x = pixels(a), y = pixels(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i] && ((x[i] >>> 24) || (y[i] >>> 24))) return false; return true; }
/** The game's own picture for a path in a map. The game looks in its Maps folder and ignores capitals and a dot in front. */
function gamePicture(file: string): string | null {
  const parts = file.replace(/\.(png|xnb)$/i, '').split('/').filter(s => s !== '..'), last = parts.pop()?.replace(/^\./, ''); if (!last) return null; parts.push(last); const all = new Map(Object.keys(S.index.textures).map(t => [t.toLowerCase(), t]));
  for (let n = 0; n < parts.length; n++) { const hit = all.get(`maps/${parts.slice(n).join('/')}`.toLowerCase()); if (hit) return hit; } return null;
}
interface Found { sheet: Sheet; picture: Picture | null; /** A picture this mod doesn't have yet. */ fresh?: HTMLCanvasElement; differs?: string }
interface Read { doc: MapDoc; notes: string[]; found: Found[]; missing: string[] }

/** Finds a picture for every tileset: the game's, one already in this mod, or a new one from the chosen files. */
async function match(doc: MapDoc, file: (path: string) => File | null): Promise<Pick<Read, 'found' | 'missing'>> {
  const p = S.project!, used = sheetsInUse(doc), found: Found[] = [], missing: string[] = [], mine = Object.keys(p.textures).filter(t => t.includes(MOD)), known = (asset: string, c?: HTMLCanvasElement): Picture => ({ image: asset, w: c?.width ?? (p.textures[asset] ?? S.index.textures[asset]).w, h: c?.height ?? (p.textures[asset] ?? S.index.textures[asset]).h });
  for (const sheet of doc.sheets) {
    const game = gamePicture(sheet.image), f = file(sheet.image); let c: HTMLCanvasElement | null = null;
    if (f) { const url = URL.createObjectURL(f); try { c = await readImage(url); } catch { throw new Error(`"${f.name}" isn't a picture the editor can open.`); } finally { URL.revokeObjectURL(url); } if (c.width > 8192 || c.height > 8192 || c.width < 16 || c.height < 16) throw new Error(`"${f.name}" needs to be between 16 and 8192 pixels on each side.`); }
    if (game && (!c || samePicture(c, await wholeImage(game)) || (p.textures[game] && samePicture(c, await wholeImage(game, true))))) { found.push({ sheet, picture: known(game) }); continue; }
    if (c) { let own = ''; for (const t of mine) if (p.textures[t].w === c.width && p.textures[t].h === c.height && samePicture(c, await wholeImage(t))) { own = t; break; } found.push(own ? { sheet, picture: known(own) } : { sheet, picture: { image: '', w: c.width, h: c.height }, fresh: c, differs: game ? base(sheet.image) : undefined }); continue; }
    const own = mine.find(t => base(t).replace(`${MOD}_`, '').toLowerCase() === bare(sheet.image).toLowerCase()); if (own) { found.push({ sheet, picture: known(own) }); continue; }
    found.push({ sheet, picture: null }); if (used.has(sheet)) missing.push(sheet.image);
  }
  return { found, missing: [...new Set(missing)] };
}
/** An open spot as near to the middle as there is. */
function arrival(d: MapDoc) { const cx = Math.floor(d.w / 2), cy = Math.floor(d.h / 2); let best = { x: cx, y: cy }, far = Infinity; for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) { const n = (x - cx) ** 2 + (y - cy) ** 2; if (n < far && !blocked(d, x, y)) { best = { x, y }; far = n; } } return best; }

export function OpenTiled({ close, place }: { close: () => void; place: (name: string, d: MapDoc, at: { x: number; y: number }) => void }) {
  useStore(); const [files, setFiles] = useState(new Map<string, File>()), [chosen, setChosen] = useState(''), [read, setRead] = useState<Read | null>(null), [needs, setNeeds] = useState<string[]>([]), [error, setError] = useState(''), [without, setWithout] = useState(false), [name, setName] = useState(''), [into, setInto] = useState('new'), [busy, setBusy] = useState(false);
  const one = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null), here = S.mapAsset, open = getMap(here), p = S.project!;
  const maps = useMemo(() => [...files.keys()].filter(f => /\.tmx$/i.test(f)).sort(), [files]), map = maps.includes(chosen) ? chosen : maps[0] ?? '';
  const add = (list: FileList | null) => { if (!list?.length) return; const next = new Map(files); for (const f of list) next.set(f.webkitRelativePath || f.name, f); setFiles(next); if (![...next.keys()].some(f => /\.tmx$/i.test(f))) setError([...next.keys()].some(f => /\.(tbin|tmj|json)$/i.test(f)) ? 'The editor opens Tiled maps that end in .tmx. Open your map in Tiled, choose File > Save As, and pick "Tiled map files (*.tmx)".' : 'Choose the map too. Its name ends in .tmx.'); };
  useEffect(() => { if (map) { setName(bare(map).replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim()); setInto(open && bare(map).toLowerCase() === here.replace('Maps/', '').replace(`${MOD}_`, '').toLowerCase() ? 'here' : 'new'); setWithout(false); } }, [map]);
  useEffect(() => {
    let live = true; setRead(null); setNeeds([]); if (!map) return; setError('');
    const lower = new Map([...files].map(([k, f]) => [k.toLowerCase(), f])), dir = dirOf(map), file = (path: string) => lower.get(joinPath(dir, path).toLowerCase()) ?? [...lower].find(([k]) => base(k) === base(path).toLowerCase())?.[1] ?? null;
    void (async () => {
      if (files.get(map)!.size > 60e6) throw new Error('That map is too big to open.');
      const r = await readTiled(await files.get(map)!.text(), async path => await file(path)?.text() ?? null); if (!live) return; if (!r.doc) return setNeeds(r.needs);
      const doc = ownIds(r.doc, [p.uniqueId, ...p.formerIds ?? []]), m = await match(doc, file); if (live) setRead({ doc, notes: r.notes, ...m });
    })().catch(e => { if (live) setError((e as Error).message); }); return () => { live = false; };
  }, [files, map]);
  const taken = Object.keys(p.areas).some(k => k.toLowerCase() === slug(name).toLowerCase()), fits = !!open && !!read && (isNewMap(here) || (read.doc.w === open.w && read.doc.h === open.h)), fresh = read?.found.filter(f => f.fresh) ?? [], ready = !!read && !busy && (!read.missing.length || without) && (into === 'here' ? fits : !!slug(name) && !taken);
  function run() {
    setBusy(true); const pics = new Map<Sheet, Picture | null>(), same = new Map<string, Picture>();
    for (const f of read!.found) {
      if (!f.fresh) { pics.set(f.sheet, f.picture); continue; } let pic = same.get(f.sheet.image);
      if (!pic) { const image = freeTexture(`Mods/${MOD}/${slug(bare(f.sheet.image)) || 'Tiles'}`), c = newCanvas(f.fresh.width, f.fresh.height); c.getContext('2d', { willReadFrequently: true })!.drawImage(f.fresh, 0, 0); addTexture(image, c); same.set(f.sheet.image, pic = { image, w: c.width, h: c.height }); }
      pics.set(f.sheet, pic);
    }
    const was = into === 'here' ? open! : undefined, { doc, lost } = settle(read!.doc, s => pics.get(s) ?? null, was), left = lost === 1 ? '1 tile was left out.' : `${lost} tiles were left out.`;
    if (was) { const put = (d: MapDoc) => setMap(here, d); put(doc); record(`map:${here}`, { undo: () => put(was), redo: () => put(doc) }); toast(`${mapTitle(here)} is now the map from Tiled.${lost ? ` ${left}` : ''} Undo puts the old one back.`); }
    else { place(name.trim(), doc, arrival(doc)); if (lost) toast(`Area created. ${left}`); }
    close(); notify();
  }
  const list = (l: string[]) => <ul>{l.slice(0, 12).map(n => <li key={n}>{n}</li>)}{l.length > 12 && <li>and {l.length - 12} more</li>}</ul>;
  return <Dialog title="Open a Tiled map" close={close}>
    <p>Choose the map (.tmx) with its tilesets (.tsx) and pictures (.png), or the whole folder. You don't need the game's own pictures.</p>
    <div className="split"><button autoFocus onClick={() => one.current!.click()}>{files.size ? 'Add files' : 'Choose files'}</button><button onClick={() => folder.current!.click()}>Choose a folder</button></div>
    <input ref={one} type="file" multiple accept=".tmx,.tsx,.png,.tbin,.tmj" hidden aria-label="Files" onChange={e => { add(e.target.files); e.target.value = ''; }} /><input ref={el => { folder.current = el; el?.setAttribute('webkitdirectory', ''); }} type="file" hidden aria-label="Folder" onChange={e => { add(e.target.files); e.target.value = ''; }} />
    {maps.length > 1 && <label className="field">Map<select value={map} onChange={e => setChosen(e.target.value)}>{maps.map(m => <option key={m}>{m}</option>)}</select></label>}
    {error && <p className="bad" role="alert">{error}</p>}
    {needs.length > 0 && <div className="bad" role="alert">This map also needs these tilesets. Add them to go on.{list(needs)}</div>}
    {map && !read && !error && !needs.length && <p>Reading the map…</p>}
    {read && <>
      <p>{read.doc.w} × {read.doc.h} tiles.{fresh.length > 0 && ` ${fresh.length === 1 ? '1 new picture' : `${fresh.length} new pictures`} will be added to your mod.`}</p>
      {read.missing.length > 0 && <div className="bad" role="alert">These pictures are used on the map but weren't found:{list(read.missing)}<label className="check"><input type="checkbox" checked={without} onChange={e => setWithout(e.target.checked)} />Go on without them and leave their tiles empty</label></div>}
      {fresh.some(f => f.differs) && <p className="note">Not the same as the game's, so your mod gets its own copy: {[...new Set(fresh.flatMap(f => f.differs ?? []))].join(', ')}.</p>}
      {read.notes.length > 0 && <div className="note">{list(read.notes)}</div>}
      {open && <label className="field">Use it as<select value={into} onChange={e => setInto(e.target.value)}><option value="new">A new area</option><option value="here">The new version of {mapTitle(here)}</option></select></label>}
      {into === 'here' ? !fits && open && <p className="bad">{mapTitle(here)} belongs to the game and is {open.w} × {open.h} tiles, so its new version has to be the same size.</p> : <><label className="field">Name<input value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>{taken && <p className="bad">You already have an area with that name.</p>}</>}
    </>}
    <footer><button onClick={close}>Cancel</button><button className="primary" disabled={!ready} onClick={run}>{into === 'here' ? 'Replace map' : 'Create area'}</button></footer></Dialog>;
}
