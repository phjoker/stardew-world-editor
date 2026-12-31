import { useEffect, useMemo, useRef, useState } from 'react';
import type { JsonObject, MapDoc, Props, Stamp, Warp } from '../shared/model.ts';
import { MOD, formatWarps, isNewMap, parseWarps, sheetOf } from '../shared/model.ts';
import { S, ask, entry, getImage, getMap, icon, keys, label, loadMap, locationOf, mapOf, mapTitle, markMap, notify, revertMap, seasonal, setEntry, setMap, originalMap, storeVersion, useLook, textureExists, textureSize, toast, touch, useStore, addTexture, newCanvas } from './store.ts';
import type { Edit } from './mapengine.ts';
import { Renderer, T, THINGS, apply, beginStroke, blocked, copyArea, drawStamp, drawThing, endStroke, inOrder, layerOf, setProps, stampEdits, thingUnder, useSheet } from './mapengine.ts';
import { PRESETS } from './presets.ts';
import { Dialog, IconPic, Search } from './ui.tsx';
import { slug } from '../shared/model.ts';
import type { Placed } from '../shared/model.ts';
import { MONSTERS } from '../shared/monsters.ts';
import { OUTDOOR, TERRAINS, isTerrainTile, paintTerrain, terrainAt } from '../shared/terrain.ts';
import { FLOORS, TRIMS, WALLPAPERS, WALLS, isRoomTile, ownAt, ownTemplate, paintOwn, paintRoom, roomAt } from '../shared/rooms.ts';
import { ITEM_TABLES, freeTexture, itemInfo, newId, record, setList, setPlaced } from './store.ts';
import { drawCell } from './mapengine.ts';
import { OpenTiled, saveForTiled } from './Tiled.tsx';

type Tool = 'move' | 'paint' | 'box' | 'fill' | 'erase' | 'copy' | 'exit';
const TOOLS: { id: Tool; name: string; key: string; hint: string }[] = [
  { id: 'move', name: 'Select', key: 'v', hint: 'Click a tile to see and change what it does. Drag exits and people to move them.' },
  { id: 'paint', name: 'Paint', key: 'b', hint: 'Pick tiles, objects or a scene piece on the right, then paint. Right-click the map to pick up a tile.' },
  { id: 'box', name: 'Box', key: 'r', hint: 'Drag a rectangle to fill it with the chosen tiles.' },
  { id: 'fill', name: 'Fill', key: 'g', hint: 'Click to replace every matching tile connected to this one.' },
  { id: 'erase', name: 'Erase', key: 'e', hint: 'Click a thing to remove it, or drag to clear more. The ground stays unless you hold Shift.' },
  { id: 'copy', name: 'Copy', key: 'c', hint: 'Drag around anything on any map to pick it up, then paint it anywhere.' },
  { id: 'exit', name: 'Exit', key: 'x', hint: 'Click the tile that should lead somewhere else.' },
];
const LAYER_NAMES: Record<string, string> = { Back: 'Ground', Buildings: 'Solid things', Paths: 'Trees and objects', Front: 'In front', AlwaysFront: 'Above everything' };
const layerName = (id: string) => { const m = /^([A-Za-z]+?)(-?\d*)$/.exec(id); return m && LAYER_NAMES[m[1]] ? LAYER_NAMES[m[1]] + (m[2] ? ` ${m[2]}` : '') : id; };

// kept outside the component so switching tabs doesn't lose them
const ui = { tool: 'move' as Tool, brush: null as Stamp | null, layer: 'Back', terrain: null as string | null, room: { wall: 0, floor: 0 }, thing: null as Pick<Placed, 'kind' | 'ref' | 'mode'> | null, tab: 'terrain' as 'terrain' | 'tiles' | 'objects' | 'enemies' | 'pieces' | 'people', sheet: '', views: new Map<string, { x: number; y: number; zoom: number }>(), hidden: new Set<string>(), grid: false, walk: false, dim: false };
let dragging: { stamp?: Stamp; person?: string; thing?: typeof ui.thing } | null = null;

export function WorldView() {
  useStore();
  const [, tick] = useState(0), refresh = () => tick(n => n + 1);
  const [sel, setSel] = useState<{ x: number; y: number } | null>(null);
  const [exit, setExit] = useState<{ x: number; y: number } | null>(null);
  const [dialog, setDialog] = useState<'new' | 'size' | 'tiled' | null>(null);
  const doc = getMap(S.mapAsset);
  useEffect(() => { setSel(null); }, [S.mapAsset]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return;
      const t = TOOLS.find(x => x.key === e.key.toLowerCase());
      if (t && !S.pick) { ui.tool = t.id; refresh(); }
      if (e.key === 'Escape') { if (document.querySelector('dialog[open]')) return; if (S.pick) return stopPick(); ui.brush = null; ui.terrain = null; ui.thing = null; ui.tool = 'move'; refresh(); }
    };
    addEventListener('keydown', down); return () => removeEventListener('keydown', down);
  }, []);
  const setTool = (t: Tool) => { ui.tool = t; refresh(); };
  const setBrush = (b: Stamp | null) => { ui.brush = b; ui.terrain = null; ui.thing = null; if (b && !['paint', 'box', 'fill'].includes(ui.tool)) ui.tool = 'paint'; refresh(); };
  if (doc && !layerOf(doc, ui.layer)) ui.layer = 'Back';

  return <div className="world">
    <MapList onNew={() => setDialog('new')} onTiled={() => setDialog('tiled')} />
    <main className="stage">
      <div className="toolbar">
        {!S.pick && <div className="seg">{TOOLS.map(t => <button key={t.id} className={ui.tool === t.id ? 'on' : ''} title={`${t.name} (${t.key.toUpperCase()})`} onClick={() => setTool(t.id)}>{t.name}</button>)}</div>}
        <span className={S.pick ? 'hint asking' : 'hint'}>{S.pick ? S.pick.text : (ui.tool === 'paint' || ui.tool === 'box') && ui.terrain ? TERRAINS.find(t => t.id === ui.terrain)?.hint ?? (ui.terrain === 'room' ? 'Drag to lay a floor. Its walls and edges follow. Leave a one-tile gap at the bottom for a door.' : 'Drag to paint your own ground. Its edges join up.') : ui.tool === 'paint' && ui.thing ? 'Click a clear tile to put it there. Use Select to move it or change how it behaves.' : TOOLS.find(t => t.id === ui.tool)!.hint}</span>
        {S.pick && <><button className="ghost" onClick={stopPick}>{S.pick.skip ? 'Skip' : 'Cancel'}</button></>}
      </div>
      {doc ? <Canvas doc={doc} asset={S.mapAsset} sel={sel} onSelect={setSel} onExit={setExit} onBrush={setBrush} refresh={refresh} /> : <div className="empty">Opening map…</div>}
      <div className="statusbar">
        <label><input type="checkbox" checked={ui.grid} onChange={e => { ui.grid = e.target.checked; refresh(); }} />Grid</label>
        <label><input type="checkbox" checked={ui.walk} onChange={e => { ui.walk = e.target.checked; refresh(); }} />Blocked tiles</label>
        <label><input type="checkbox" checked={ui.dim} onChange={e => { ui.dim = e.target.checked; refresh(); }} />Fade layers</label>
        <span id="coords" />
        {doc && isNewMap(S.mapAsset) && <button className="ghost" onClick={() => setDialog('size')}>{doc.w} × {doc.h} tiles, resize</button>}
      </div>
    </main>
    <aside className="side">
      {sel && doc && ui.tool === 'move' ? <TilePanel doc={doc} asset={S.mapAsset} at={sel} onConnect={setExit} close={() => setSel(null)} /> : <Palette doc={doc} setBrush={setBrush} refresh={refresh} />}
      {doc && <Layers doc={doc} refresh={refresh} />}
    </aside>
    {exit && doc && <ExitDialog doc={doc} asset={S.mapAsset} at={exit} close={() => setExit(null)} />}
    {dialog === 'new' && <NewArea close={() => setDialog(null)} />}
    {dialog === 'tiled' && <OpenTiled close={() => setDialog(null)} place={placeArea} />}
    {dialog === 'size' && doc && <Resize doc={doc} close={() => setDialog(null)} />}
  </div>;
}

/** Leaves a "click a tile" request, going back to the screen that asked. */
function stopPick() { const p = S.pick!; S.pick = null; if (p.skip) p.skip(); else if (p.back) S.view = p.back; notify(); }
function openMap(asset: string) { S.mapAsset = asset; notify(); }

function MapList({ onNew, onTiled }: { onNew: () => void; onTiled: () => void }) {
  const [q, setQ] = useState(''), p = S.project!;
  const groups = useMemo(() => {
    const places = new Set(Object.keys(entry('Data/Locations', 'Town') ? S.index.maps : {}).filter(m => keys('Data/Locations').some(k => mapOf(k) === m)));
    ['Maps/Farm', 'Maps/FarmHouse', 'Maps/FarmHouse1', 'Maps/FarmHouse2'].forEach(m => places.add(m));
    const all = Object.keys(S.index.maps);
    return { places: all.filter(m => places.has(m)), farms: all.filter(m => m.startsWith('Maps/Farm_') && !places.has(m)), mines: all.filter(m => m.startsWith('Maps/Mines/')), other: all.filter(m => !places.has(m) && !m.startsWith('Maps/Farm_') && !m.startsWith('Maps/Mines/')) };
  }, [entry('Data/Locations', 'Town')]);
  const mine = p.maps.filter(isNewMap), edited = p.maps.filter(m => !isNewMap(m));
  const row = (m: string) => <button key={m} className={'row' + (S.mapAsset === m ? ' on' : '')} title={mapTitle(m)} onClick={() => openMap(m)}><span>{mapTitle(m)}</span>{p.maps.includes(m) && !isNewMap(m) && <i className="dot" title="Changed in this mod" />}</button>;
  const group = (title: string, list: string[], open = false) => { const f = list.filter(m => mapTitle(m).toLowerCase().includes(q.toLowerCase())); return f.length > 0 && <details key={title + !!q} open={open || !!q}><summary>{title}<span>{f.length}</span></summary>{f.map(row)}</details>; };
  return <nav className="list">
    <button className="primary" onClick={onNew}>New area</button><button className="ghost" onClick={onTiled}>Open a Tiled map</button>
    <Search value={q} onChange={setQ} placeholder="Find a map" />
    <div className="scroll">
      {group('Your areas', mine, true)}{group('Changed maps', edited, true)}{group('Places in the valley', groups.places, true)}{group('Other farm types', groups.farms)}{group('Mine levels', groups.mines)}{group('Festivals and variants', groups.other)}
    </div>
  </nav>;
}

interface Marker { kind: 'warp' | 'person' | 'placed'; put?: Placed; x: number; y: number; text: string; i: number; person?: string }
let seen = { doc: null as MapDoc | null, asset: '', props: null as unknown, version: -1, list: [] as Marker[] };
/** Everything shown on top of a map. Worked out once per change, because the map is redrawn on every mouse move. */
function markers(doc: MapDoc, asset: string): Marker[] {
  if (seen.doc !== doc || seen.asset !== asset || seen.props !== doc.props || seen.version !== storeVersion()) seen = { doc, asset, props: doc.props, version: storeVersion(), list: findMarkers(doc, asset) };
  return [...seen.list];
}
function findMarkers(doc: MapDoc, asset: string): Marker[] {
  const loc = locationOf(asset);
  const warps = parseWarps(doc.props.Warp).map((w, i): Marker => ({ kind: 'warp', x: w.x, y: w.y, text: mapTitle(mapOf(w.to) ?? `Maps/${w.to}`), i }));
  const people = keys('Data/Characters').flatMap(k => (((entry('Data/Characters', k) as JsonObject)?.Home as JsonObject[] | null) ?? []).slice(0, 1).filter(h => h.Location === loc && h.Tile).map((h): Marker => ({ kind: 'person', x: (h.Tile as { X: number }).X, y: (h.Tile as unknown as { Y: number }).Y, text: label('Data/Characters', k), i: 0, person: k })));
  const things = (S.project!.placed ?? []).flatMap((p, i): Marker[] => p.location === loc ? [{ kind: 'placed', x: p.x, y: p.y, text: thingName(p) + (p.count > 1 ? ` ×${p.count}` : ''), i, put: p }] : []);
  return [...warps, ...things, ...people];
}
const thingName = (p: Pick<Placed, 'kind' | 'ref'>) => p.kind === 'monster' ? label('Data/Monsters', p.ref) : itemInfo(p.ref)?.name ?? p.ref;
const thingIcon = (p: Pick<Placed, 'kind' | 'ref'>) => p.kind === 'monster' ? icon('Data/Monsters', p.ref) : itemInfo(p.ref)?.icon ?? null;
function putThing(doc: MapDoc, asset: string, t: NonNullable<typeof ui.thing>, h: { x: number; y: number }) {
  if (asset.startsWith('Maps/Mines/')) return toast('The mines are built fresh each visit, so things can\'t be placed there by hand.');
  if (h.x < 0 || h.y < 0 || h.x >= doc.w || h.y >= doc.h || blocked(doc, h.x, h.y)) return toast('Something is in the way there. Pick a clear tile.');
  const list = S.project!.placed ?? [], location = locationOf(asset);
  if (list.some(p => p.location === location && p.x === h.x && p.y === h.y)) return toast('Something is already placed on that tile.');
  setPlaced([...list, { id: newId(), location, x: h.x, y: h.y, kind: t.kind, ref: t.ref, mode: t.mode, count: 1 }]);
}
function setHome(person: string, location: string, x: number, y: number) {
  const c = structuredClone(entry('Data/Characters', person)) as JsonObject, home = (c.Home as JsonObject[] | null) ?? [];
  const h: JsonObject = { Id: 'Default', Condition: null, Direction: 'down', ...home[0], Location: location, Tile: { X: x, Y: y } };
  c.Home = [h, ...home.slice(1)]; setEntry('Data/Characters', person, c, `map:${S.mapAsset}`);
}

function Canvas({ doc, asset, sel, onSelect, onExit, onBrush, refresh }: { doc: MapDoc; asset: string; sel: { x: number; y: number } | null; onSelect: (p: { x: number; y: number } | null) => void; onExit: (p: { x: number; y: number }) => void; onBrush: (b: Stamp | null) => void; refresh: () => void }) {
  const box = useRef<HTMLDivElement>(null), ref = useRef<HTMLCanvasElement>(null), frame = useRef(0);
  const st = useRef({ hover: null as { x: number; y: number } | null, drag: null as null | { mode: 'pan' | 'paint' | 'box' | 'marker'; sx: number; sy: number; ox: number; oy: number; marker?: Marker; erase?: boolean }, space: false, last: '', land: null as string | null, dy: 0, only: null as null | ((layer: string) => boolean) }).current;
  const props = useRef({ doc, asset, sel }); props.current = { doc, asset, sel };
  const engine = useMemo(() => new Renderer(() => draw()), []);
  const view = () => { let v = ui.views.get(props.current.asset); if (!v) { const b = box.current!, d = props.current.doc, z = Math.max(0.5, Math.min(3, Math.floor(Math.min(b.clientWidth / d.w, b.clientHeight / d.h) / T * 2) / 2)); ui.views.set(props.current.asset, v = { zoom: z < 1 ? 1.5 : z, x: 0, y: 0 }); v.x = (d.w * T * v.zoom - b.clientWidth) / 2; v.y = (d.h * T * v.zoom - b.clientHeight) / 2; } return v; };
  const draw = () => { cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(paint); };

  function paint() {
    const c = ref.current, b = box.current; if (!c || !b) return;
    const { doc: d, asset: a, sel: s } = props.current, v = view(), r = devicePixelRatio || 1, W = b.clientWidth, H = b.clientHeight;
    if (c.width !== Math.round(W * r) || c.height !== Math.round(H * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
    const g = c.getContext('2d')!; g.setTransform(r, 0, 0, r, 0, 0); g.fillStyle = '#12110f'; g.fillRect(0, 0, W, H);
    const size = T * v.zoom, X = (x: number) => x * size - v.x, Y = (y: number) => y * size - v.y;
    g.fillStyle = '#000'; g.fillRect(X(0), Y(0), d.w * size, d.h * size);
    engine.draw(g, d, v, ui.hidden, ui.dim ? ui.layer : null);
    const x0 = Math.max(0, Math.floor(v.x / size)), y0 = Math.max(0, Math.floor(v.y / size)), x1 = Math.min(d.w, Math.ceil((v.x + W) / size)), y1 = Math.min(d.h, Math.ceil((v.y + H) / size));
    if (ui.walk) { g.fillStyle = 'rgba(214,69,65,.42)'; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (blocked(d, x, y)) g.fillRect(X(x), Y(y), size, size); }
    if (ui.grid && size >= 8) { g.strokeStyle = 'rgba(255,255,255,.16)'; g.lineWidth = 1; g.beginPath(); for (let x = x0; x <= x1; x++) { g.moveTo(X(x) + .5, Y(y0)); g.lineTo(X(x) + .5, Y(y1)); } for (let y = y0; y <= y1; y++) { g.moveTo(X(x0), Y(y) + .5); g.lineTo(X(x1), Y(y) + .5); } g.stroke(); }
    g.font = '600 11px system-ui';
    for (const m of markers(d, a)) {
      const moving = st.drag?.marker && st.drag.marker.kind === m.kind && st.drag.marker.i === m.i && st.drag.marker.person === m.person && st.hover, mx = moving ? st.hover!.x : m.x, my = moving ? st.hover!.y : m.y;
      if (m.kind === 'person' || m.kind === 'placed') {
        const ic = m.put ? thingIcon(m.put) : icon('Data/Characters', m.person!), img = ic && getImage(ic.texture);
        if (img && ic) { g.imageSmoothingEnabled = false; const k = size / T; g.drawImage(img, ic.x, ic.y, ic.w, ic.h, X(mx) + (size - ic.w * k) / 2, Y(my + 1) - ic.h * k, ic.w * k, ic.h * k); }
        if (size >= 20) tag(g, m.text, X(mx) + size / 2, Y(my + 1) + 3, m.kind === 'person' ? '#2f5d3a' : m.put!.kind === 'monster' ? '#7a2f2a' : '#6a4a1c');
      } else { g.fillStyle = 'rgba(76,141,214,.55)'; g.fillRect(X(mx), Y(my), size, size); g.strokeStyle = '#9ccbff'; g.lineWidth = 1.5; g.strokeRect(X(mx) + 1, Y(my) + 1, size - 2, size - 2); if (st.hover && Math.abs(st.hover.x - mx) < 2 && Math.abs(st.hover.y - my) < 2) tag(g, `To ${m.text}`, X(mx) + size / 2, Y(my + 1) + 3, '#28527f'); }
    }
    if (s) { g.strokeStyle = '#ffd257'; g.lineWidth = 2; g.strokeRect(X(s.x), Y(s.y), size, size); }
    const h = st.hover; if (!h) return;
    if (st.drag?.mode === 'box') { const q = rect(st.drag.sx, st.drag.sy, h.x, h.y); g.fillStyle = 'rgba(255,210,87,.18)'; g.fillRect(X(q.x), Y(q.y), q.w * size, q.h * size); g.strokeStyle = '#ffd257'; g.lineWidth = 2; g.strokeRect(X(q.x), Y(q.y), q.w * size, q.h * size); return; }
    const ghost = dragging?.stamp ?? (ui.tool === 'paint' && !S.pick ? ui.brush : null);
    if (ghost) { g.globalAlpha = .75; g.imageSmoothingEnabled = false; const o = origin(ghost, h); drawStamp(g, ghost, size, X(o.x), Y(o.y)); g.globalAlpha = 1; g.strokeStyle = '#ffd257'; g.lineWidth = 1.5; g.strokeRect(X(o.x), Y(o.y), ghost.w * size, ghost.h * size); }
    else {
      const t = dragging?.thing ?? (ui.tool === 'paint' && !S.pick ? ui.thing : null), ic = t && thingIcon(t), img = ic && getImage(ic.texture);
      if (img && ic) { const k = size / T; g.globalAlpha = .75; g.imageSmoothingEnabled = false; g.drawImage(img, ic.x, ic.y, ic.w, ic.h, X(h.x) + (size - ic.w * k) / 2, Y(h.y + 1) - ic.h * k, ic.w * k, ic.h * k); g.globalAlpha = 1; }
      g.strokeStyle = ui.terrain && ui.tool === 'paint' ? '#ffd257' : 'rgba(255,255,255,.8)'; g.lineWidth = 1.5; g.strokeRect(X(h.x), Y(h.y), size, size);
    }
  }
  const origin = (s: Stamp, h: { x: number; y: number }) => ({ x: h.x - Math.floor((s.w - 1) / 2), y: h.y - (s.h - 1) });

  useEffect(draw);
  useEffect(() => {
    const ro = new ResizeObserver(draw); ro.observe(box.current!);
    const key = (e: KeyboardEvent) => { if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT|BUTTON/.test((e.target as HTMLElement).tagName)) { st.space = e.type === 'keydown'; e.preventDefault(); } };
    addEventListener('keydown', key); addEventListener('keyup', key);
    const c = ref.current!, wheel = (e: WheelEvent) => {
      e.preventDefault(); const v = view();
      if (e.ctrlKey || e.metaKey) zoomAt(v, e.offsetX, e.offsetY, Math.exp(-e.deltaY / 120)); else { v.x += e.shiftKey ? e.deltaY : e.deltaX; v.y += e.shiftKey ? 0 : e.deltaY; }
      draw();
    };
    c.addEventListener('wheel', wheel, { passive: false });
    return () => { ro.disconnect(); removeEventListener('keydown', key); removeEventListener('keyup', key); c.removeEventListener('wheel', wheel); cancelAnimationFrame(frame.current); };
  }, []);
  const zoomAt = (v: { x: number; y: number; zoom: number }, px: number, py: number, k: number) => { const z = Math.max(0.25, Math.min(8, v.zoom * k)), f = z / v.zoom; v.x = (v.x + px) * f - px; v.y = (v.y + py) * f - py; v.zoom = z; };
  const zoom = (k: number) => { const b = box.current!; zoomAt(view(), b.clientWidth / 2, b.clientHeight / 2, k); draw(); };
  const tileAt = (e: { clientX: number; clientY: number }) => { const q = ref.current!.getBoundingClientRect(), v = view(), z = T * v.zoom; return { x: Math.floor((e.clientX - q.left + v.x) / z), y: Math.floor((e.clientY - q.top + v.y) / z) }; };

  const place = (s: Stamp, h: { x: number; y: number }) => { const o = origin(s, h); apply(asset, doc, stampEdits(doc, s, o.x, o.y, s.layers.length === 1 && s.layers[0].id === 'Paths' ? 'Paths' : ui.layer)); };
  const filled = (x: number, y: number) => doc.layers.filter(l => l.cells[y * doc.w + x] && !ui.hidden.has(l.id)).map(l => l.id);
  const clear = (x: number, y: number) => apply(asset, doc, filled(x, y).filter(st.only!).map((l): Edit => ({ x, y, layer: l, cell: 0 })));
  /** What this drag removes is settled by its first tile, so clearing a house never eats the ground around it. */
  function startErase(h: { x: number; y: number }, e: React.PointerEvent) {
    st.only = () => false; st.land = null; st.dy = 0;
    const here = filled(h.x, h.y), ground = (l: string) => l.startsWith('Back'), put = (S.project!.placed ?? []).find(p => p.location === locationOf(asset) && p.x === h.x && p.y === h.y);
    if (put) { setPlaced(S.project!.placed!.filter(p => p !== put)); return; }
    if (e.shiftKey) { st.only = () => true; return; }
    if (ui.layer !== 'Back' && here.includes(ui.layer)) { const l = ui.layer; st.only = x => x === l; return; }
    if (h.x < 0 || h.y < 0 || h.x >= doc.w || h.y >= doc.h) return;
    const outdoor = doc.sheets.find(s => s.image === OUTDOOR), room = roomAt(doc, h.x, h.y), own = ownHere(h.x, h.y), drawn = (l: string) => { const c = layerOf(doc, l)!.cells[h.y * doc.w + h.x], s = sheetOf(doc, c); return !!s && ((s === outdoor && isTerrainTile(c - s.first)) || (!!room && isRoomTile(s.image, c - s.first)) || (!!own && own.solid === true && l === 'Buildings' && s.image === own.image)); };
    const things = here.filter(l => !ground(l)), standing = things.filter(l => !drawn(l));
    if (standing.length) { st.only = l => standing.includes(l); return; }
    const q = ref.current!.getBoundingClientRect(), v = view(), z = T * v.zoom, under = ui.hidden.has('Paths') || things.length ? null : thingUnder(doc, (e.clientX - q.left + v.x) / z, (e.clientY - q.top + v.y) / z);
    if (under) { st.only = l => l === 'Paths'; clear(under.x, under.y); return; }
    if (own) { st.land = `own:${own.id}`; return; } if (room === 'room') { st.land = 'room'; return; } if (room) { toast('Erase the floor in front of this wall to take it away.'); return; }
    const land = outdoor ? terrainAt(doc, outdoor.first, h.x, h.y) : null;
    if (land === 'cliff-face') toast('Erase the raised ground above this rock face to lower it.');
    else if (outdoor && things.length && land !== 'fence' && h.y + 1 < doc.h && terrainAt(doc, outdoor.first, h.x, h.y + 1) === 'fence') { st.land = 'fence'; st.dy = 1; } // the top half of a fence post
    else if (land) st.land = land;
    else if (things.length) st.only = l => !ground(l); // the game's own cliffs, which the editor doesn't rebuild
    else if (here.length) toast('Only ground is left here. Paint over it, or hold Shift to clear it completely.');
  }
  const ownHere = (x: number, y: number) => (S.project!.terrains ?? []).find(t => { const s = doc.sheets.find(q => q.image === t.image); return s && ownAt(doc, s.first, s.columns, t, x, y); });
  const landAt = (id: string, x: number, y: number) => id === 'room' ? roomAt(doc, x, y) === 'room' : id.startsWith('own:') ? ownHere(x, y)?.id === id.slice(4) : terrainAt(doc, doc.sheets.find(s => s.image === OUTDOOR)!.first, x, y) === id;
  function land(id: string, points: { x: number; y: number }[], on: boolean) {
    if (id === 'room') { const trims = useSheet(doc, TRIMS), walls = useSheet(doc, WALLS); if (trims && walls) apply(asset, doc, paintRoom(doc, trims.first, walls.first, ui.room, points, on)); return; }
    if (id.startsWith('own:')) { const t = S.project!.terrains?.find(x => x.id === id.slice(4)), s = t && useSheet(doc, t.image); if (t && s) apply(asset, doc, paintOwn(doc, s.first, s.columns, t, points, on)); return; }
    const s = useSheet(doc, OUTDOOR); if (s) apply(asset, doc, paintTerrain(doc, s.first, id, points, on));
  }
  function use(h: { x: number; y: number }) {
    const k = `${h.x},${h.y}`; if (k === st.last) return; const from = st.last ? st.last.split(',').map(Number) : [h.x, h.y]; st.last = k;
    // a fast drag skips tiles, so fill in the line between
    const n = Math.max(1, Math.abs(h.x - from[0]), Math.abs(h.y - from[1])), line = Array.from({ length: n }, (_, i) => ({ x: Math.round(from[0] + (h.x - from[0]) * (i + 1) / n), y: Math.round(from[1] + (h.y - from[1]) * (i + 1) / n) }));
    if (ui.tool === 'erase' && st.land) { const id = st.land; land(id, line.map(p => ({ x: p.x, y: p.y + st.dy })).filter(p => p.x >= 0 && p.y >= 0 && p.x < doc.w && p.y < doc.h && landAt(id, p.x, p.y)), false); return; }
    if (ui.tool === 'paint' && ui.terrain) { land(ui.terrain, line, true); return; }
    if (ui.tool === 'erase') { for (const p of line) if (p.x >= 0 && p.y >= 0 && p.x < doc.w && p.y < doc.h) clear(p.x, p.y); }
    else if (ui.brush) { const d0 = st.drag!, b = ui.brush; for (const p of line) if ((p.x - d0.sx) % b.w === 0 && (p.y - d0.sy) % b.h === 0) place(b, p); }
  }
  function fill(h: { x: number; y: number }) {
    const b = ui.brush, l = layerOf(doc, ui.layer); if (ui.terrain) return toast('Use Paint or Box to lay terrain.'); if (!b) return toast('Pick some tiles first, on the right.');
    const from = l?.cells[h.y * doc.w + h.x] ?? 0, seen = new Set<number>([h.y * doc.w + h.x]), todo = [...seen], edits: Edit[] = [], src = stampEdits(doc, b, 0, 0, ui.layer);
    while (todo.length) {
      const at = todo.pop()!, x = at % doc.w, y = Math.floor(at / doc.w), s = src.find(e => e.x === ((x - h.x) % b.w + b.w) % b.w && e.y === ((y - h.y) % b.h + b.h) % b.h);
      if (s) edits.push({ ...s, x, y });
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) { const n = ny * doc.w + nx; if (nx >= 0 && ny >= 0 && nx < doc.w && ny < doc.h && !seen.has(n) && (l?.cells[n] ?? 0) === from) { seen.add(n); todo.push(n); } }
    }
    apply(asset, doc, edits);
  }

  const down = (e: React.PointerEvent) => {
    ref.current!.setPointerCapture(e.pointerId); const h = tileAt(e), on = h.x >= 0 && h.y >= 0 && h.x < doc.w && h.y < doc.h; st.last = '';
    if (e.button === 1 || st.space) { st.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: view().x, oy: view().y }; return; }
    if (S.pick) { if (on && e.button === 0) { const p = S.pick; if (!p.solid && blocked(doc, h.x, h.y)) return toast('Nobody can stand on that tile. Pick a clear one.'); if (p.avoid?.x === h.x && p.avoid.y === h.y) return toast('Players arrive on that tile, so they would be sent straight back. Pick another one.'); S.pick = null; p.done(locationOf(asset), h.x, h.y); if (p.back) S.view = p.back; notify(); } return; }
    if (e.button === 2) { // pick up the top visible tile
      const l = [...inOrder(doc)].reverse().find(x => !ui.hidden.has(x.id) && x.cells[h.y * doc.w + h.x]); if (l && on) { ui.layer = l.id; onBrush(copyArea(doc, 'tile', h.x, h.y, 1, 1, [l.id])); } return;
    }
    const start = { sx: h.x, sy: h.y, ox: 0, oy: 0 };
    if (ui.tool === 'move') {
      const m = markers(doc, asset).reverse().find(m => m.x === h.x && (m.y === h.y || (m.kind !== 'warp' && m.y - 1 === h.y)));
      if (m) { st.drag = { mode: 'marker', marker: m, ...start }; if (m.kind === 'person') S.person = m.person!; } else st.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: view().x, oy: view().y };
      onSelect(on || m?.kind === 'warp' ? (m ? { x: m.x, y: m.y } : h) : null); return;
    }
    if (ui.tool === 'exit') { if (on || (h.x >= -1 && h.y >= -1 && h.x <= doc.w && h.y <= doc.h)) onExit(h); return; }
    if (ui.tool === 'fill') { if (on) fill(h); return; }
    if (ui.tool === 'box' || ui.tool === 'copy') { if (ui.tool === 'box' && !ui.brush && !ui.terrain) return toast('Pick some tiles first, on the right.'); st.drag = { mode: 'box', ...start }; return; }
    if (ui.tool === 'paint' && ui.thing) { putThing(doc, asset, ui.thing, h); return; }
    if (ui.tool === 'paint' && !ui.brush && !ui.terrain) return toast('Pick some tiles, an object or a scene piece first, on the right.');
    st.drag = { mode: 'paint', ...start }; beginStroke(asset); if (ui.tool === 'erase') startErase(h, e); use(h);
  };
  const move = (e: React.PointerEvent) => {
    const h = tileAt(e); st.hover = h; const c = document.getElementById('coords'); if (c) c.textContent = `Tile ${h.x}, ${h.y}`;
    if (st.drag?.mode === 'pan') { const v = view(); v.x = st.drag.ox - (e.clientX - st.drag.sx); v.y = st.drag.oy - (e.clientY - st.drag.sy); }
    if (st.drag?.mode === 'paint') use(h);
    draw();
  };
  const up = (e: React.PointerEvent) => {
    const d = st.drag, h = tileAt(e); st.drag = null; if (!d) return;
    if (d.mode === 'paint') { endStroke(doc); notify(); }
    if (d.mode === 'marker' && (h.x !== d.marker!.x || h.y !== d.marker!.y) && (h.x !== d.sx || h.y !== d.sy)) {
      const m = d.marker!; if (m.kind === 'person') setHome(m.person!, locationOf(asset), h.x, h.y); else if (m.kind === 'placed') { if (blocked(doc, h.x, h.y)) { toast('Something is in the way there. Pick a clear tile.'); refresh(); return; } setPlaced(S.project!.placed!.map((p, i) => i === m.i ? { ...p, x: h.x, y: h.y } : p)); } else { const w = parseWarps(doc.props.Warp); w[m.i] = { ...w[m.i], x: h.x, y: h.y }; setProps(asset, doc, { ...doc.props, Warp: formatWarps(w) }); }
      onSelect(h);
    }
    if (d.mode === 'box') {
      const q = rect(d.sx, d.sy, h.x, h.y), x = Math.max(0, q.x), y = Math.max(0, q.y), w = Math.min(doc.w, q.x + q.w) - x, hh = Math.min(doc.h, q.y + q.h) - y;
      if (w > 0 && hh > 0) {
        if (ui.tool === 'copy') onBrush(copyArea(doc, 'Copied piece', x, y, w, hh));
        else if (ui.terrain) land(ui.terrain, Array.from({ length: w * hh }, (_, i) => ({ x: x + i % w, y: y + Math.floor(i / w) })), true);
        else { const b = ui.brush!, src = stampEdits(doc, b, 0, 0, ui.layer), out: Edit[] = []; for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) for (const s of src) if (s.x === i % b.w && s.y === j % b.h) out.push({ ...s, x: x + i, y: y + j }); apply(asset, doc, out); }
      }
    }
    refresh(); draw();
  };

  async function drop(e: React.DragEvent) {
    e.preventDefault(); const h = tileAt(e), f = e.dataTransfer.files[0], d = dragging; dragging = null;
    if (d?.stamp) { place(d.stamp, h); ui.brush = d.stamp; ui.tool = 'paint'; refresh(); }
    else if (d?.thing) { putThing(doc, asset, d.thing, h); ui.tool = 'move'; onSelect(h); }
    else if (d?.person) { setHome(d.person, locationOf(asset), h.x, h.y); S.person = d.person; ui.tool = 'move'; onSelect(h); }
    else if (f) { const s = await importTiles(f); if (s) { place(s, h); onBrush(s); } }
  }
  return <div className="canvas" ref={box} onDragOver={e => { e.preventDefault(); st.hover = tileAt(e); draw(); }} onDrop={drop}>
    <canvas ref={ref} data-testid="map" style={{ cursor: S.pick || ui.tool !== 'move' ? 'crosshair' : 'default' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => { if (!st.drag) { st.hover = null; draw(); } }} onContextMenu={e => e.preventDefault()} />
    <div className="zoom"><button title="Zoom out" onClick={() => zoom(1 / 1.25)}>−</button><button title="Zoom in" onClick={() => zoom(1.25)}>+</button><button title="Show the whole map" onClick={() => { const b = box.current!, v = view(); v.zoom = Math.max(.25, Math.min(b.clientWidth / doc.w, b.clientHeight / doc.h) / T); v.x = (doc.w * T * v.zoom - b.clientWidth) / 2; v.y = (doc.h * T * v.zoom - b.clientHeight) / 2; draw(); }}>Fit</button></div>
  </div>;
}
const rect = (a: number, b: number, c: number, d: number) => ({ x: Math.min(a, c), y: Math.min(b, d), w: Math.abs(a - c) + 1, h: Math.abs(b - d) + 1 });
function tag(g: CanvasRenderingContext2D, s: string, x: number, y: number, bg: string) { const w = g.measureText(s).width + 10; g.fillStyle = bg; g.beginPath(); g.roundRect(x - w / 2, y, w, 17, 3); g.fill(); g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText(s, x, y + 12.5); g.textAlign = 'left'; }

/** Turns a picture dropped on the map into tiles you can paint with. */
async function importTiles(f: File): Promise<Stamp | null> {
  if (!/^image\//.test(f.type)) { toast('Drop a picture file, such as a PNG.'); return null; }
  const img = await createImageBitmap(f); if (img.width > 4096 || img.height > 4096) { toast('That picture is too large. Use one up to 4096 pixels wide and tall.'); return null; }
  const w = Math.ceil(img.width / T), h = Math.ceil(img.height / T), c = newCanvas(w * T, h * T); c.getContext('2d', { willReadFrequently: true })!.drawImage(img, 0, 0);
  const base = slug(f.name.replace(/\.[^.]+$/, '')) || 'Picture'; const name = freeTexture(`Mods/${MOD}/${base}`);
  addTexture(name, c);
  return { name: base, w, h, layers: [{ id: ui.layer, cells: Array.from({ length: w * h }, (_, i) => ({ img: name, idx: i })) }] };
}

function StampPic({ stamp, size }: { stamp: Stamp; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null); useLook();
  useEffect(() => { const c = ref.current!, r = devicePixelRatio || 1; c.width = size * r; c.height = size * r; const g = c.getContext('2d')!; g.scale(r, r); g.imageSmoothingEnabled = false; const cell = Math.min(size / stamp.w, size / stamp.h, 32); drawStamp(g, stamp, cell, (size - cell * stamp.w) / 2, (size - cell * stamp.h) / 2); });
  return <canvas ref={ref} style={{ width: size, height: size }} />;
}
function TerrainPic({ icon: tiles }: { icon: number[] }) {
  const ref = useRef<HTMLCanvasElement>(null); useLook();
  useEffect(() => { const c = ref.current!; c.width = 48; c.height = tiles.length / 3 * 16; const g = c.getContext('2d')!; tiles.forEach((t, i) => { drawCell(g, OUTDOOR, 175, i % 3 * 16, Math.floor(i / 3) * 16); drawCell(g, OUTDOOR, t, i % 3 * 16, Math.floor(i / 3) * 16); }); });
  return <canvas ref={ref} style={{ width: 84, height: 84, objectFit: 'contain', imageRendering: 'pixelated' }} />;
}
function RoomPic() {
  const ref = useRef<HTMLCanvasElement>(null); useLook();
  useEffect(() => { const c = ref.current!; c.width = 48; c.height = 80; const g = c.getContext('2d')!, w = ui.room.wall % 16 + Math.floor(ui.room.wall / 16) * 48, f = 336 + ui.room.floor % 8 * 2 + Math.floor(ui.room.floor / 8) * 32; for (let x = 0; x < 3; x++) for (let y = 0; y < 5; y++) drawCell(g, WALLS, y < 3 ? w + y * 16 : f + x % 2 + (y - 3) * 16, x * 16, y * 16); });
  return <canvas ref={ref} style={{ width: 84, height: 84, objectFit: 'contain', imageRendering: 'pixelated' }} />;
}
/** The game's wallpapers or floors, to click one. */
function RoomStyle({ kind, refresh }: { kind: 'wall' | 'floor'; refresh: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null), wall = kind === 'wall', w = wall ? 16 : 32, h = wall ? 48 : 32, across = 256 / w, all = wall ? WALLPAPERS : FLOORS; useLook();
  useEffect(() => { const c = ref.current!, src = getImage(WALLS); c.width = 256; c.height = all / across * h; if (!src) return; const g = c.getContext('2d')!, n = ui.room[kind]; g.drawImage(src, 0, wall ? 0 : 336, 256, c.height, 0, 0, 256, c.height); g.strokeStyle = '#ffd257'; g.lineWidth = 2; g.strokeRect(n % across * w + 1, Math.floor(n / across) * h + 1, w - 2, h - 2); });
  return <details><summary>{wall ? 'Wallpaper' : 'Floor'}<span>{ui.room[kind] + 1}</span></summary><canvas ref={ref} data-testid={kind} className="styles" onClick={e => { const r = e.currentTarget.getBoundingClientRect(), n = Math.floor((e.clientX - r.left) / r.width * across) + Math.floor((e.clientY - r.top) / r.height * (all / across)) * across; ui.room = { ...ui.room, [kind]: Math.max(0, Math.min(all - 1, n)) }; refresh(); }} /></details>;
}
function OwnGround({ close, done }: { close: () => void; done: (id: string) => void }) {
  const [name, setName] = useState(''), [colour, setColour] = useState('#b98a5a'), [solid, setSolid] = useState(false);
  const create = () => {
    const c = newCanvas(64, 64), g = c.getContext('2d', { willReadFrequently: true })!, img = g.createImageData(64, 64); img.data.set(ownTemplate([1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16)) as [number, number, number])); g.putImageData(img, 0, 0);
    const image = freeTexture(`Mods/${MOD}/Ground${slug(name)}`); addTexture(image, c);
    const id = newId(); setList('terrains', [...(S.project!.terrains ?? []), { id, name: name.trim(), image, x: 0, y: 0, ...(solid ? { solid } : {}) }], `map:${S.mapAsset}`); close(); done(id && `own:${id}`); toast('Ready to paint. Use "Draw this one" to give it your own look.');
  };
  return <Dialog title="Your own ground" close={close}><p>You get a picture with 16 tiles: the middle, the edges and the corners. Paint over them in Art, and the ground joins up wherever you lay it.</p><label className="field">Name<input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Red clay" /></label><label className="field">Colour to start from<input type="color" value={colour} onChange={e => setColour(e.target.value)} /></label><label className="check"><input type="checkbox" checked={solid} onChange={e => setSolid(e.target.checked)} />Players can't walk on it, like lava or a pond</label><footer><button onClick={close}>Cancel</button><button className="primary" disabled={!slug(name)} onClick={create}>Create</button></footer></Dialog>;
}
function ThingPic({ i }: { i: number }) {
  const ref = useRef<HTMLCanvasElement>(null); useLook();
  useEffect(() => { const c = ref.current!; c.width = 112; c.height = 112; const t = THINGS[i], a = t.art(S.season), g = c.getContext('2d')!, k = Math.min(112 / a.w, 112 / a.h, 5); g.imageSmoothingEnabled = false; const s = T * k; drawThing(g, t.index, t.tree ? { SpawnTree: t.tree } : undefined, (112 - a.w * k) / 2 - a.dx * s, (112 - a.h * k) / 2 - a.dy * s, s); });
  return <canvas ref={ref} style={{ width: 56, height: 56 }} />;
}

function Palette({ doc, setBrush, refresh }: { doc: MapDoc | null; setBrush: (b: Stamp | null) => void; refresh: () => void }) {
  const [presets, setPresets] = useState<Stamp[]>([]), p = S.project!, [q, setQ] = useState(''), [own, setOwn] = useState(false), lay = (id: string) => { setBrush(null); ui.terrain = id; if (ui.tool !== 'box') ui.tool = 'paint'; refresh(); };
  useEffect(() => { let live = true; const got = new Map<string, Promise<MapDoc>>(), map = (m: string) => { if (!got.has(m)) got.set(m, originalMap(m)); return got.get(m)!; }; void Promise.all(PRESETS.map(async s => { const d = await map(s.map); const piece = copyArea(d, s.name, s.x, s.y, s.w, s.h, d.layers.map(l => l.id).filter(l => l !== 'Paths' && (s.ground || !l.startsWith('Back')))); for (const l of piece.layers) for (const c of l.cells) if (c?.props?.Action) { const { Action: _, ...rest } = c.props; c.props = rest; } return { ...piece, fixed: true }; })).then(x => { if (live) setPresets(x); }); return () => { live = false; }; }, []);
  const tabs = [['terrain', 'Terrain'], ['pieces', 'Scenery'], ['objects', 'Objects'], ['enemies', 'Enemies'], ['people', 'People'], ['tiles', 'Tiles']] as const;
  const drag = (what: NonNullable<typeof dragging>) => ({ draggable: true, onDragStart: (e: React.DragEvent) => { dragging = what; e.dataTransfer.setData('text/plain', 'x'); e.dataTransfer.effectAllowed = 'copy'; }, onDragEnd: () => { dragging = null; } });
  const piece = (s: Stamp, mine = -1) => <div key={s.name + mine} className={'card' + (ui.brush === s ? ' on' : '')} {...drag({ stamp: s })} onClick={() => setBrush(s)}><StampPic stamp={s} size={84} /><span>{s.name}</span>{mine >= 0 && <button className="x" title="Remove from this list" onClick={e => { e.stopPropagation(); p.stamps.splice(mine, 1); touch(); }}>×</button>}</div>;
  const thing = (t: NonNullable<typeof ui.thing>) => <div key={t.kind + t.ref} className={'card' + (ui.thing?.ref === t.ref && ui.thing.kind === t.kind ? ' on' : '')} {...drag({ thing: t })} onClick={() => { setBrush(null); ui.thing = t; ui.tool = 'paint'; refresh(); }}><IconPic icon={thingIcon(t)} size={48} /><span>{thingName(t)}</span></div>;
  return <section className="palette">
    <div className="tabs">{tabs.map(([id, n]) => <button key={id} className={ui.tab === id ? 'on' : ''} onClick={() => { ui.tab = id; setQ(''); refresh(); }}>{n}</button>)}</div>
    {ui.tab === 'terrain' && <div className="scroll"><div className="cards">{TERRAINS.map(t => <div key={t.id} className={'card' + (ui.terrain === t.id ? ' on' : '')} onClick={() => lay(t.id)}><TerrainPic icon={t.icon} /><span>{t.name}</span></div>)}</div>
      <h4>Rooms</h4><div className="cards"><div className={'card' + (ui.terrain === 'room' ? ' on' : '')} onClick={() => lay('room')}><RoomPic /><span>Room</span></div></div>{ui.terrain === 'room' && <><RoomStyle kind="wall" refresh={refresh} /><RoomStyle kind="floor" refresh={refresh} /></>}
      <h4>Your own ground</h4><div className="cards">{(p.terrains ?? []).map(t => <div key={t.id} className={'card' + (ui.terrain === `own:${t.id}` ? ' on' : '')} onClick={() => lay(`own:${t.id}`)}><IconPic icon={{ texture: t.image, x: t.x * T, y: t.y * T, w: 64, h: 64 }} size={64} /><span>{t.name}</span><button className="x" title="Remove from this list" onClick={e => { e.stopPropagation(); if (ui.terrain === `own:${t.id}`) ui.terrain = null; setList('terrains', p.terrains!.filter(x => x !== t), `map:${S.mapAsset}`); }}>×</button></div>)}</div>
      <div className="split"><button onClick={() => setOwn(true)}>Make your own ground</button>{ui.terrain?.startsWith('own:') && <button onClick={() => { S.art = { asset: p.terrains!.find(t => `own:${t.id}` === ui.terrain)!.image, focus: null }; S.view = 'art'; notify(); }}>Draw this one</button>}</div>{own && <OwnGround close={() => setOwn(false)} done={lay} />}
      <p className="note">Pick one and drag on the map. Edges, corners and rock faces join up by themselves. Erase takes terrain away and closes the gap.</p></div>}
    {ui.tab === 'enemies' && <><div className="split"><button className="primary" onClick={() => { S.dataAsset = 'Data/Monsters'; S.dataKey = null; S.view = 'data'; notify(); }}>New or edit enemies</button></div><Search value={q} onChange={setQ} placeholder="Find an enemy" /><div className="scroll"><div className="cards">{keys('Data/Monsters').filter(k => (k in MONSTERS || p.monsters?.[k]) && label('Data/Monsters', k).toLowerCase().includes(q.toLowerCase())).map(k => thing({ kind: 'monster', ref: k, mode: 'daily' }))}</div><p className="note">Enemies come back every morning and are gone by night, so they never end up in anyone's save.</p></div></>}
    {ui.tab === 'pieces' && <div className="scroll">
      {ui.brush?.name === 'Copied piece' && !p.stamps.includes(ui.brush) && <div className="copied"><StampPic stamp={ui.brush} size={64} /><button onClick={async () => { const n = await ask({ title: 'Name this piece', value: 'My piece', ok: 'Keep piece' }); if (n) { const b = ui.brush!; b.name = n; p.stamps.push(b); touch(); } }}>Keep this piece</button></div>}
      {p.stamps.length > 0 && <><h4>Your pieces</h4><div className="cards">{p.stamps.map((s, i) => piece(s, i))}</div></>}
      <h4>From the valley</h4><div className="cards">{presets.map(s => piece(s))}</div>
      <p className="note">Drag a piece onto the map, or click it and paint. Use Copy to pick up anything from any map.</p>
    </div>}
    {ui.tab === 'objects' && <Search value={q} onChange={setQ} placeholder="Find any item, machine or furniture" />}
    {ui.tab === 'objects' && q && <div className="scroll"><div className="cards">{ITEM_TABLES.flatMap(([l, a]) => keys(a).filter(k => label(a, k).toLowerCase().includes(q.toLowerCase())).map(k => thing({ kind: 'item', ref: `(${l})${k}`, mode: l === 'O' ? 'pickup' : l === 'W' ? 'chest' : 'fixed' }))).slice(0, 90)}</div><p className="note">These are put in place by a small code mod that Make mod builds for you.</p></div>}
    {ui.tab === 'objects' && !q && <div className="scroll">{[...new Set(THINGS.map(t => t.group))].map(gp => <div key={gp}><h4>{gp}</h4><div className="cards">{THINGS.map((t, i) => { if (t.group !== gp) return null; const s: Stamp = { name: t.name, w: 1, h: 1, layers: [{ id: 'Paths', cells: [{ img: 'Maps/paths', idx: t.index, ...(t.tree ? { props: { SpawnTree: t.tree } } : {}) }] }] }; return <div key={t.name} className={'card' + (ui.brush?.name === t.name ? ' on' : '')} {...drag({ stamp: s })} onClick={() => setBrush(s)}><ThingPic i={i} /><span>{t.name}</span></div>; })}</div></div>)}
      <p className="note">The game puts these in place when it first creates an area. On the original maps they appear in new saves; in your own areas they appear the first time a save loads the mod.</p></div>}
    {ui.tab === 'tiles' && doc && <Tiles doc={doc} setBrush={setBrush} refresh={refresh} />}
    {ui.tab === 'people' && <><Search value={q} onChange={setQ} placeholder="Find a person" /><div className="scroll"><div className="cards">{keys('Data/Characters').filter(k => label('Data/Characters', k).toLowerCase().includes(q.toLowerCase())).map(k => <div key={k} className={'card' + (S.person === k ? ' on' : '')} {...drag({ person: k })} onClick={() => { S.person = k; const h = ((entry('Data/Characters', k) as JsonObject).Home as JsonObject[])?.[0], m = h && mapOf(h.Location as string); if (m) openMap(m); else notify(); }}><IconPic icon={icon('Data/Characters', k)} size={56} /><span>{label('Data/Characters', k)}</span></div>)}</div><p className="note">Drag someone onto the map to move their home there. Click them to go to where they live.</p></div></>}
  </section>;
}

function Tiles({ doc, setBrush, refresh }: { doc: MapDoc; setBrush: (b: Stamp | null) => void; refresh: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null), sel = useRef<{ x: number; y: number; w: number; h: number } | null>(null), from = useRef<{ x: number; y: number } | null>(null), [k, setK] = useState(1.5);
  const mine = Object.keys(S.project!.textures).filter(t => t.startsWith('Mods/') && !doc.sheets.some(s => s.image === t));
  const used = doc.sheets.map(s => s.image), image = used.includes(ui.sheet) || S.sheets.some(s => s.image === ui.sheet) || mine.includes(ui.sheet) ? ui.sheet : (used.find(u => u !== 'Maps/paths') ?? 'Maps/spring_outdoorsTileSheet');
  const src = getImage(seasonal(image)), cols = textureSize(image) ? Math.floor(textureSize(image).w / T) : 1;
  const draw = () => { const c = ref.current; if (!c || !src) return; c.width = src.width; c.height = src.height; const g = c.getContext('2d')!; g.drawImage(src, 0, 0); const s = sel.current; if (s) { g.fillStyle = 'rgba(255,210,87,.25)'; g.fillRect(s.x * T, s.y * T, s.w * T, s.h * T); g.strokeStyle = '#ffd257'; g.lineWidth = 1; g.strokeRect(s.x * T + .5, s.y * T + .5, s.w * T - 1, s.h * T - 1); } };
  useEffect(draw); useEffect(() => { sel.current = null; }, [image]);
  const at = (e: React.PointerEvent) => { const q = ref.current!.getBoundingClientRect(); return { x: Math.min(cols - 1, Math.max(0, Math.floor((e.clientX - q.left) / T / k))), y: Math.max(0, Math.floor((e.clientY - q.top) / T / k)) }; };
  const nice = (i: string) => i.replace(/^Maps\//, '').replace(`Mods/${MOD}/`, 'Yours: ').replace(/^(spring|summer|fall|winter)_/, '');
  return <>
    <div className="bar"><select aria-label="Tileset" value={image} onChange={e => { ui.sheet = e.target.value; refresh(); }}><optgroup label="On this map">{used.map(i => <option key={i} value={i}>{nice(i)}</option>)}</optgroup>{mine.length > 0 && <optgroup label="Your art">{mine.map(i => <option key={i} value={i}>{nice(i)}</option>)}</optgroup>}<optgroup label="All tilesets">{S.sheets.filter(s => !used.includes(s.image) && !/Maps\/(summer|fall|winter)_/.test(s.image)).map(s => <option key={s.image} value={s.image}>{nice(s.image)}</option>)}</optgroup></select><button onClick={() => setK(k >= 3 ? 1 : k + .5)} title="Tile size">{k}×</button><button onClick={() => { S.art = { asset: seasonal(image), focus: null }; S.view = 'art'; notify(); }}>Draw</button></div>
    <div className="sheet"><canvas ref={ref} data-testid="tiles" style={{ width: (src?.width ?? 1) * k, height: (src?.height ?? 1) * k }}
      onPointerDown={e => { ref.current!.setPointerCapture(e.pointerId); from.current = at(e); sel.current = { ...from.current, w: 1, h: 1 }; draw(); }}
      onPointerMove={e => { if (!from.current) return; const b = at(e); sel.current = rect(from.current.x, from.current.y, b.x, b.y); draw(); }}
      onPointerUp={() => { const s = sel.current; from.current = null; if (s) setBrush({ name: 'tiles', w: s.w, h: s.h, layers: [{ id: ui.layer, cells: Array.from({ length: s.w * s.h }, (_, i) => ({ img: image, idx: (s.y + Math.floor(i / s.w)) * cols + s.x + i % s.w })) }] }); }} /></div>
    <p className="note">Tiles go on the layer chosen below: <b>{layerName(ui.layer)}</b>. Drop a PNG on the map to add your own.</p>
  </>;
}

function Layers({ doc, refresh }: { doc: MapDoc; refresh: () => void }) {
  const missing = ['Paths', 'AlwaysFront', 'Back2', 'Buildings2', 'Front2'].filter(l => !layerOf(doc, l));
  return <section className="layers"><h4>Layers{missing.length > 0 && <select aria-label="Add layer" value="" onChange={e => { doc.layers.push({ id: e.target.value, visible: true, cells: new Array(doc.w * doc.h).fill(0), anim: {}, props: {} }); ui.layer = e.target.value; markMap(S.mapAsset); refresh(); }}><option value="">Add…</option>{missing.map(l => <option key={l} value={l}>{layerName(l)}</option>)}</select>}</h4>
    {inOrder(doc).reverse().map(l => <div key={l.id} className={'layer' + (ui.layer === l.id ? ' on' : '')} title={l.id}>
      <input type="checkbox" aria-label={`Show ${layerName(l.id)}`} checked={!ui.hidden.has(l.id)} onChange={() => { if (ui.hidden.has(l.id)) ui.hidden.delete(l.id); else ui.hidden.add(l.id); refresh(); }} /><button onClick={() => { ui.layer = l.id; refresh(); }}>{layerName(l.id)}</button></div>)}
    <button className="ghost" onClick={() => { S.dataAsset = 'Data/Locations'; S.dataKey = locationOf(S.mapAsset); S.view = 'data'; notify(); }}>Fish, forage and music</button><button className="ghost" title="A zip with this map and its pictures, to work on in Tiled" onClick={() => saveForTiled(S.mapAsset)}>Save for Tiled</button>
    {S.project!.maps.includes(S.mapAsset) && <button className="danger" onClick={async () => {
      const own = isNewMap(S.mapAsset), a = S.mapAsset; if (await ask({ title: own ? `Delete ${mapTitle(a)}?` : `Put the original ${mapTitle(a)} map back?`, body: own ? "This removes the area from your mod. It can't be undone." : "This removes every change you made to this map. It can't be undone.", ok: own ? 'Delete area' : 'Put it back', danger: true }) === null) return;
      if (own) { delete S.project!.areas[a.slice(`Maps/${MOD}_`.length)]; setEntry('Data/Locations', a.slice(5), undefined); S.project!.placed = S.project!.placed?.filter(t => t.location !== a.slice(5)); S.mapAsset = 'Maps/Town'; } revertMap(a);
    }}>{isNewMap(S.mapAsset) ? 'Delete this area' : 'Put the original map back'}</button>}
  </section>;
}

function TilePanel({ doc, asset, at, onConnect, close }: { doc: MapDoc; asset: string; at: { x: number; y: number }; onConnect: (at: { x: number; y: number }) => void; close: () => void }) {
  const i = at.y * doc.w + at.x, warps = parseWarps(doc.props.Warp), wi = warps.findIndex(w => w.x === at.x && w.y === at.y), warp = warps[wi];
  const inMap = at.x >= 0 && at.y >= 0 && at.x < doc.w && at.y < doc.h, b = layerOf(doc, 'Buildings'), solid = inMap && !!b?.cells[i];
  const set = (layer: string, props: Props) => { const l = layerOf(doc, layer)!; apply(asset, doc, [{ x: at.x, y: at.y, layer, cell: l.cells[i], anim: l.anim[i], props }]); notify(); };
  const action = b?.props[i]?.Action ?? '', kind = action.startsWith('Dialogue ') ? 'talk' : action.startsWith('OpenShop ') ? 'shop' : /^(LockedDoor)?Warp /.test(action) ? 'door' : action ? 'other' : '';
  const setAction = (v: string) => { const p = { ...b!.props[i] }; if (v) p.Action = v; else delete p.Action; set('Buildings', p); };
  const people = markers(doc, asset).filter(m => m.kind === 'person' && m.x === at.x && m.y === at.y);
  return <section className="palette tile"><header><h3>Tile {at.x}, {at.y}</h3><button className="x" title="Close" onClick={close}>×</button></header><div className="scroll">
    {people.map(m => <div key={m.person} className="block"><b>{m.text} lives here</b><button onClick={() => { S.person = m.person!; S.view = 'people'; notify(); }}>Edit {m.text}</button></div>)}
    {markers(doc, asset).filter(m => m.put && m.x === at.x && m.y === at.y).map(m => { const t = m.put!, set = (v: Partial<Placed>) => setPlaced(S.project!.placed!.map(p => p === t ? { ...p, ...v } : p)); return <div key={t.id} className="block"><b className="item"><IconPic icon={thingIcon(t)} size={32} />{thingName(t)}</b>
      {t.kind === 'item' && <label className="field">How it's found<select value={t.mode} onChange={e => set({ mode: e.target.value as Placed['mode'] })}><option value="pickup">Lying here once, to pick up</option>{!t.ref.startsWith('(F)') && <option value="daily">Here again every day</option>}<option value="fixed">Stays put, like a machine or ornament</option><option value="chest">In a gift box</option></select></label>}
      {(t.kind === 'monster' || t.mode !== 'fixed') && <label className="field">How many<input type="number" min={1} max={99} value={t.count} onChange={e => set({ count: Math.max(1, Math.min(99, Math.round(+e.target.value) || 1)) })} /></label>}
      <div className="split">{t.kind === 'monster' && <button onClick={() => { S.dataAsset = 'Data/Monsters'; S.dataKey = t.ref; S.view = 'data'; notify(); }}>Edit this enemy</button>}<button className="danger" onClick={() => { setPlaced(S.project!.placed!.filter(p => p !== t)); }}>Take it away</button></div></div>; })}
    {warp && <div className="block"><b>Exit to {mapTitle(mapOf(warp.to) ?? warp.to)}</b><p>Players arrive at tile {warp.tx}, {warp.ty}.</p><button onClick={() => { const m = mapOf(warp.to); if (m) openMap(m); }}>Go there</button><button className="danger" onClick={() => { setProps(asset, doc, { ...doc.props, Warp: formatWarps(warps.filter((_, n) => n !== wi)) }); notify(); }}>Remove exit</button></div>}
    {inMap && <div className="block"><b>When a player clicks this</b>
      {solid ? <><select aria-label="Action" value={kind} onChange={e => setAction({ '': '', talk: 'Dialogue Hello there!', shop: 'OpenShop SeedShop', door: action, other: 'Letter' }[e.target.value] ?? '')}><option value="">Nothing happens</option><option value="talk">Show a message</option><option value="shop">Open a shop</option>{kind === 'door' && <option value="door">Go through a door</option>}<option value="other">Something else (advanced)</option></select>
        {kind === 'talk' && <textarea aria-label="Message" value={action.slice(9)} onChange={e => setAction('Dialogue ' + e.target.value)} />}
        {kind === 'shop' && <select aria-label="Shop" value={action.split(' ')[1]} onChange={e => setAction('OpenShop ' + e.target.value)}><ShopOptions /></select>}
        {(kind === 'other' || kind === 'door') && <input aria-label="Action command" value={action} onChange={e => setAction(e.target.value)} />}<button onClick={() => onConnect(at)}>{kind === 'door' ? 'Lead somewhere else' : 'Make this a door'}</button></> : <p>Nothing solid here. Use Exit to make a spot players walk through.</p>}</div>}
    {inMap && solid && <label className="check"><input type="checkbox" checked={'Passable' in (b!.props[i] ?? {})} onChange={e => { const p = { ...b!.props[i] }; if (e.target.checked) p.Passable = 'T'; else delete p.Passable; set('Buildings', p); }} />Let players walk through it</label>}
    {inMap && !solid && !!layerOf(doc, 'Back')?.cells[i] && <label className="check"><input type="checkbox" checked={'NoSpawn' in (layerOf(doc, 'Back')!.props[i] ?? {})} onChange={e => { const p = { ...layerOf(doc, 'Back')!.props[i] }; if (e.target.checked) p.NoSpawn = 'All'; else delete p.NoSpawn; set('Back', p); }} />Keep weeds and forage off this tile</label>}
    {inMap && <><h4>On this tile</h4>{inOrder(doc).reverse().filter(l => l.cells[i]).map(l => { const s = sheetOf(doc, l.cells[i])!, all = { ...s.props[l.cells[i] - s.first], ...l.props[i] }; return <div key={l.id} className="stack"><StampPic stamp={copyArea(doc, '', at.x, at.y, 1, 1, [l.id])} size={32} /><div><b>{layerName(l.id)}</b><small>{s.image.split('/').pop()} #{l.cells[i] - s.first}{l.anim[i] ? ', animated' : ''}{Object.entries(all).filter(([k]) => !k.startsWith('@')).map(([k, v]) => ` · ${k}: ${v}`)}</small></div></div>; })}</>}
  </div></section>;
}
function ShopOptions() { return <>{keys('Data/Shops').map(k => <option key={k} value={k}>{k.replaceAll(`${MOD}_`, '')}</option>)}</>; }

function ExitDialog({ doc, asset, at, close }: { doc: MapDoc; asset: string; at: { x: number; y: number }; close: () => void }) {
  const [to, setTo] = useState('');
  const places = [...Object.keys(S.project!.areas).map(k => `${MOD}_${k}`), ...keys('Data/Locations').filter(k => !k.startsWith(MOD) && mapOf(k) && !k.startsWith('Farm_')), 'Farm'].sort((a, b) => +b.startsWith(MOD) - +a.startsWith(MOD) || mapTitle(mapOf(a)!).localeCompare(mapTitle(mapOf(b)!)));
  const here = locationOf(asset), solid = !!layerOf(doc, 'Buildings')?.cells[at.y * doc.w + at.x] && at.x >= 0 && at.x < doc.w;
  const free = (d: MapDoc, x: number, y: number) => [[0, 1], [0, -1], [1, 0], [-1, 0]].map(([a, b]) => [x + a, y + b]).find(([a, b]) => a >= 0 && b >= 0 && a < d.w && b < d.h && !blocked(d, a, b)) ?? [x, y + 1];
  function go() {
    const target = mapOf(to)!; close(); openMap(target);
    S.pick = { text: `Click where players should arrive in ${mapTitle(target)}.`, done: (_, x, y) => {
      if (solid) { const b = layerOf(doc, 'Buildings')!, i = at.y * doc.w + at.x; apply(asset, doc, [{ ...at, layer: 'Buildings', cell: b.cells[i], anim: b.anim[i], props: { ...b.props[i], Action: `Warp ${x} ${y} ${to}` } }]); }
      else setProps(asset, doc, { ...doc.props, Warp: formatWarps([...parseWarps(doc.props.Warp).filter(w => w.x !== at.x || w.y !== at.y), { ...at, to, tx: x, ty: y }]) });
      const [bx, by] = free(doc, at.x, at.y);
      setTimeout(() => { S.pick = { text: 'Now click the tile that leads back, or skip.', avoid: { x, y }, skip: () => {}, done: (_l, rx, ry) => { const d2 = getMap(target)!; const w: Warp = { x: rx, y: ry, to: here, tx: bx, ty: by }; setProps(target, d2, { ...d2.props, Warp: formatWarps([...parseWarps(d2.props.Warp).filter(q => q.x !== rx || q.y !== ry), w]) }); toast(`${mapTitle(asset)} and ${mapTitle(target)} are connected both ways.`); } }; notify(); });
    } }; notify();
  }
  return <Dialog title="Where does this lead?" close={close}><p>{solid ? 'Something solid is on this tile, so players will click it like a door.' : 'Players will leave when they walk onto this tile.'}</p>
    <label className="field">Destination<select autoFocus value={to} onChange={e => setTo(e.target.value)}><option value="">Choose a place</option>{places.filter(p => p !== here).map(p => <option key={p} value={p}>{mapTitle(mapOf(p)!)}{p.startsWith(MOD) && ' (yours)'}</option>)}</select></label>
    <footer><button onClick={close}>Cancel</button><button className="primary" disabled={!to} onClick={go}>Choose arrival tile</button></footer></Dialog>;
}

const GROUND: Record<string, { name: string; img: string; idx: number[] }> = {
  grass: { name: 'Grass field', img: 'Maps/spring_outdoorsTileSheet', idx: [175] },
  sand: { name: 'Sandy beach', img: 'Maps/spring_beach', idx: [42] },
};
/** Adds a new place to the mod and opens it. Players who get there without an exit arrive at `at`. */
function placeArea(name: string, d: MapDoc, at: { x: number; y: number }) {
  const key = slug(name), asset = `Maps/${MOD}_${key}`; S.project!.areas[key] = { displayName: name };
  setEntry('Data/Locations', `${MOD}_${key}`, { DisplayName: name, DefaultArrivalTile: { X: at.x, Y: at.y }, CreateOnLoad: { MapPath: asset } });
  setMap(asset, d); openMap(asset); ui.tool = 'move'; toast('Area created. Use Exit to connect it to the rest of the valley.');
}
function NewArea({ close }: { close: () => void }) {
  const [name, setName] = useState(''), [from, setFrom] = useState('grass'), [copy, setCopy] = useState('Maps/Woods'), [w, setW] = useState(40), [h, setH] = useState(30), key = slug(name), taken = Object.keys(S.project!.areas).some(k => k.toLowerCase() === key.toLowerCase());
  async function create() {
    let d: MapDoc;
    if (from === 'copy' || from === 'room') { d = structuredClone(await loadMap(from === 'room' ? 'Maps/Shed' : copy)); delete d.props.Warp; delete d.props.NPCWarp; }
    else {
      d = { w, h, sheets: [], props: /^(empty|rooms)$/.test(from) ? {} : { Outdoors: 'T' }, layers: ['Back', 'Buildings', 'Paths', 'Front', 'AlwaysFront'].map(id => ({ id, visible: true, cells: new Array(w * h).fill(0), anim: {}, props: {} })) };
      const gnd = GROUND[from], s = useSheet(d, gnd?.img ?? 'Maps/townInterior'); useSheet(d, 'Maps/paths'); if (from === 'grass') useSheet(d, 'Maps/spring_town');
      if (gnd && s) d.layers[0].cells = d.layers[0].cells.map(() => s.first + gnd.idx[Math.floor(Math.random() * gnd.idx.length)]);
    }
    if (from === 'rooms') { const trims = useSheet(d, TRIMS)!, walls = useSheet(d, WALLS)!, x0 = Math.floor(w / 2) - 4, y0 = Math.floor(h / 2) - 1; for (const e of paintRoom(d, trims.first, walls.first, { wall: 11, floor: 0 }, [...Array.from({ length: 40 }, (_, i) => ({ x: x0 + i % 8, y: y0 + Math.floor(i / 8) })), { x: x0 + 4, y: y0 + 5 }], true)) { const l = d.layers.find(q => q.id === e.layer)!, i = e.y * d.w + e.x; l.cells[i] = e.cell; if (e.props && Object.keys(e.props).length) l.props[i] = e.props; } }
    placeArea(name.trim(), d, { x: Math.floor(d.w / 2), y: Math.floor(d.h / 2) }); close();
  }
  return <Dialog title="New area" close={close}>
    <label className="field">Name<input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Hidden Grove" /></label>
    <label className="field">Start with<select value={from} onChange={e => setFrom(e.target.value)}>{Object.entries(GROUND).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}<option value="rooms">Indoors, with a room to build on</option><option value="room">A copy of the shed</option><option value="empty">Nothing, all black</option><option value="copy">A copy of an existing map</option></select></label>
    {from === 'copy' ? <label className="field">Map to copy<select value={copy} onChange={e => setCopy(e.target.value)}>{Object.keys(S.index.maps).map(m => <option key={m} value={m}>{mapTitle(m)}</option>)}</select></label>
      : from !== 'room' && <div className="two"><label className="field">Width in tiles<input type="number" min={5} max={200} value={w} onChange={e => setW(+e.target.value)} /></label><label className="field">Height in tiles<input type="number" min={5} max={200} value={h} onChange={e => setH(+e.target.value)} /></label></div>}
    {taken && <p className="bad">You already have an area with that name.</p>}
    <footer><button onClick={close}>Cancel</button><button className="primary" disabled={!key || taken || !(w >= 5 && w <= 200 && h >= 5 && h <= 200)} onClick={() => void create().catch(e => toast(e.message))}>Create area</button></footer></Dialog>;
}
function Resize({ doc, close }: { doc: MapDoc; close: () => void }) {
  const [w, setW] = useState(doc.w), [h, setH] = useState(doc.h), ok = w >= 5 && w <= 200 && h >= 5 && h <= 200;
  const run = () => {
    const move = <V,>(r: Record<string, V>) => Object.fromEntries(Object.entries(r).flatMap(([k, v]) => { const x = +k % doc.w, y = Math.floor(+k / doc.w); return x < w && y < h ? [[y * w + x, v]] : []; }));
    const asset = S.mapAsset, sized: MapDoc = { ...doc, w, h, layers: doc.layers.map(l => ({ ...l, anim: move(l.anim), props: move(l.props), cells: Array.from({ length: w * h }, (_, i) => { const x = i % w, y = Math.floor(i / w); return x < doc.w && y < doc.h ? l.cells[y * doc.w + x] : 0; }) })) }, put = (d: MapDoc) => { ui.views.delete(asset); setMap(asset, d); };
    put(sized); record(`map:${asset}`, { undo: () => put(doc), redo: () => put(sized) }); close();
  };
  return <Dialog title="Resize area" close={close}><p>Space is added or cut at the right and bottom edges. Undo puts it back.</p><div className="two"><label className="field">Width in tiles<input type="number" value={w} onChange={e => setW(+e.target.value)} /></label><label className="field">Height in tiles<input type="number" value={h} onChange={e => setH(+e.target.value)} /></label></div><footer><button onClick={close}>Cancel</button><button className="primary" disabled={!ok} onClick={run}>Resize</button></footer></Dialog>;
}
