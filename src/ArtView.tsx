import { useEffect, useMemo, useRef, useState } from 'react';
import { MOD, slug } from '../shared/model.ts';
import { S, addTexture, ask, freeTexture, getImage, markPainted, newCanvas, notify, record, replaceImage, revertTexture, bumpImages, textureExists, textureSize, toast, useStore } from './store.ts';
import { Dialog, IconPic, Search } from './ui.tsx';

type Tool = 'pencil' | 'eraser' | 'fill' | 'line' | 'rect' | 'pick' | 'select';
const TOOLS: [Tool, string, string][] = [['pencil', 'Pencil', 'b'], ['eraser', 'Eraser', 'e'], ['fill', 'Fill', 'g'], ['line', 'Line', 'l'], ['rect', 'Box', 'r'], ['pick', 'Pick colour', 'i'], ['select', 'Select', 'm']];
const ui = { tool: 'pencil' as Tool, color: '#5b8c3a', alpha: 255, size: 1, grid: 16, recent: ['#5b8c3a', '#2e4a21', '#a5d04e', '#c98d4a', '#6b3a1e', '#f4d58a', '#d64541', '#3d7fc1', '#ffffff', '#1c1220'], clip: null as HTMLCanvasElement | null };
const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
interface Box { x: number; y: number; w: number; h: number }
const FOLDERS: Record<string, string> = { Maps: 'Tilesets and items', Characters: 'Character sprites', Portraits: 'Portraits', Animals: 'Animals', Buildings: 'Buildings', TileSheets: 'Crops, tools and furniture', TerrainFeatures: 'Trees and soil', LooseSprites: 'Menus and effects', Minigames: 'Minigames' };

export function ArtView() {
  useStore(); const [q, setQ] = useState(''), [dialog, setDialog] = useState(false), p = S.project!;
  const all = useMemo(() => { const g: Record<string, string[]> = {}; for (const t of Object.keys(S.index.textures)) (g[t.split('/')[0]] ??= []).push(t); return g; }, []);
  const open = (a: string) => { S.art = { asset: a, focus: null }; notify(); }, match = (a: string) => a.toLowerCase().includes(q.toLowerCase());
  const row = (a: string) => { const s = textureSize(a); return <button key={a} className={'row' + (S.art.asset === a ? ' on' : '')} onClick={() => open(a)}>{q && <IconPic icon={{ texture: a, x: 0, y: 0, w: s.w, h: s.h }} size={24} />}<span title={a}>{a.split('/').slice(1).join('/').replace(`${MOD}/`, '').replace(`${MOD}_`, '')}</span></button>; };
  const mine = Object.keys(p.textures).filter(match);
  return <div className="world">
    <nav className="list"><button className="primary" onClick={() => setDialog(true)}>New picture</button><Search value={q} onChange={setQ} placeholder="Find a picture" />
      <div className="scroll">{mine.length > 0 && <details open><summary>In this mod<span>{mine.length}</span></summary>{mine.map(row)}</details>}
        {Object.keys(all).sort((a, b) => Object.keys(FOLDERS).indexOf(a) - Object.keys(FOLDERS).indexOf(b)).map(f => { const l = all[f].filter(match); return l.length > 0 && <Folder key={f + !!q} title={FOLDERS[f] ?? f} open={!!q || S.art.asset.startsWith(f + '/')} count={l.length}>{() => l.slice(0, q ? 60 : 1000).map(row)}</Folder>; })}</div></nav>
    {textureExists(S.art.asset) ? <Painter key={S.art.asset + p.id} asset={S.art.asset} /> : <div className="empty">Choose a picture on the left.</div>}
    {dialog && <NewPicture close={() => setDialog(false)} />}
  </div>;
}
function Folder({ title, open, count, children }: { title: string; open: boolean; count: number; children: () => React.ReactNode }) { const [o, setO] = useState(open); return <details open={o} onToggle={e => setO((e.target as HTMLDetailsElement).open)}><summary>{title}<span>{count}</span></summary>{o && children()}</details>; }

function NewPicture({ close }: { close: () => void }) {
  const [name, setName] = useState(''), [w, setW] = useState(16), [h, setH] = useState(16), [file, setFile] = useState<File | null>(null), asset = `Mods/${MOD}/${slug(name)}`, taken = freeTexture(asset) !== asset;
  const make = async () => { let c = newCanvas(w, h); if (file) { const b = await createImageBitmap(file); if (b.width > 4096 || b.height > 4096) return toast('That picture is too large. Use one up to 4096 pixels wide and tall.'); c = newCanvas(b.width, b.height); c.getContext('2d')!.drawImage(b, 0, 0); } addTexture(asset, c); S.art = { asset, focus: null }; notify(); close(); };
  return <Dialog title="New picture" close={close}><label className="field">Name<input autoFocus value={name} onChange={e => setName(e.target.value)} /></label>
    <label className="field">Start from a file (optional)<input type="file" accept="image/png" onChange={e => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !name) setName(f.name.replace(/\.[^.]+$/, '')); }} /></label>
    {!file && <div className="two"><label className="field">Width in pixels<input type="number" min={1} max={1024} value={w} onChange={e => setW(+e.target.value)} /></label><label className="field">Height in pixels<input type="number" min={1} max={1024} value={h} onChange={e => setH(+e.target.value)} /></label></div>}
    {taken && <p className="bad">You already have a picture with that name.</p>}
    <footer><button onClick={close}>Cancel</button><button className="primary" disabled={!slug(name) || taken || !(w > 0 && w <= 1024 && h > 0 && h <= 1024)} onClick={() => void make().catch(() => toast('That file could not be read as a picture.'))}>Create picture</button></footer></Dialog>;
}

function Painter({ asset }: { asset: string }) {
  useStore(); const [, tick] = useState(0), refresh = () => tick(n => n + 1);
  const box = useRef<HTMLDivElement>(null), ref = useRef<HTMLCanvasElement>(null), file = useRef<HTMLInputElement>(null), img = getImage(asset);
  const st = useRef({ v: null as null | { x: number; y: number; z: number }, hover: null as null | { x: number; y: number }, down: null as null | { x: number; y: number; before: ImageData | null; pan?: { cx: number; cy: number; ox: number; oy: number }; move?: { piece: HTMLCanvasElement; from: Box } }, last: { x: 0, y: 0 }, sel: null as Box | null, frame: 0, space: false }).current;
  const focus = S.art.focus;
  const fit = (f: Box) => { const b = box.current!, z = Math.max(1, Math.min(32, Math.floor(Math.min(b.clientWidth / (f.w + 4), b.clientHeight / (f.h + 4))))); st.v = { z, x: (f.x + f.w / 2) * z - b.clientWidth / 2, y: (f.y + f.h / 2) * z - b.clientHeight / 2 }; };
  const g2 = () => img!.getContext('2d', { willReadFrequently: true })!;
  const draw = () => { cancelAnimationFrame(st.frame); st.frame = requestAnimationFrame(() => {
    const c = ref.current, b = box.current; if (!c || !b || !img) return; if (!st.v) fit(focus ?? { x: 0, y: 0, w: img.width, h: img.height });
    const r = devicePixelRatio || 1, W = b.clientWidth, H = b.clientHeight, v = st.v!; if (c.width !== Math.round(W * r) || c.height !== Math.round(H * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
    const g = c.getContext('2d')!; g.setTransform(r, 0, 0, r, 0, 0); g.fillStyle = '#12110f'; g.fillRect(0, 0, W, H);
    const X = (x: number) => x * v.z - v.x, Y = (y: number) => y * v.z - v.y;
    g.save(); g.beginPath(); g.rect(X(0), Y(0), img.width * v.z, img.height * v.z); g.clip(); g.fillStyle = '#3a3734'; g.fillRect(0, 0, W, H); g.fillStyle = '#45413d'; for (let y = 0; y < H; y += 16) for (let x = (y / 16) % 2 * 16; x < W; x += 32) g.fillRect(x, y, 16, 16); g.restore();
    g.imageSmoothingEnabled = false; g.drawImage(img, X(0), Y(0), img.width * v.z, img.height * v.z);
    const lines = (step: number, color: string) => { g.strokeStyle = color; g.lineWidth = 1; g.beginPath(); const x0 = Math.max(0, Math.floor(v.x / v.z / step) * step), x1 = Math.min(img.width, (v.x + W) / v.z), y0 = Math.max(0, Math.floor(v.y / v.z / step) * step), y1 = Math.min(img.height, (v.y + H) / v.z); for (let x = x0; x <= x1; x += step) { g.moveTo(X(x) + .5, Y(y0)); g.lineTo(X(x) + .5, Y(y1)); } for (let y = y0; y <= y1; y += step) { g.moveTo(X(x0), Y(y) + .5); g.lineTo(X(x1), Y(y) + .5); } g.stroke(); };
    if (v.z >= 10) lines(1, 'rgba(255,255,255,.07)'); if (ui.grid && v.z * ui.grid >= 12) lines(ui.grid, 'rgba(255,255,255,.28)');
    const outline = (q: Box, col: string) => { g.strokeStyle = col; g.lineWidth = 1.5; g.strokeRect(X(q.x), Y(q.y), q.w * v.z, q.h * v.z); };
    if (focus) outline(focus, '#7fc8ff'); if (st.sel) { g.setLineDash([5, 4]); outline(st.sel, '#ffd257'); g.setLineDash([]); }
    const h = st.hover; if (h && st.down && (ui.tool === 'line' || ui.tool === 'rect') && !st.down.pan) { g.fillStyle = ui.color; shape(st.down, h, (x, y) => g.fillRect(X(x), Y(y), v.z, v.z)); } else if (h) outline({ x: h.x - Math.floor((ui.size - 1) / 2), y: h.y - Math.floor((ui.size - 1) / 2), w: ui.size, h: ui.size }, '#fff');
  }); };
  useEffect(draw); useEffect(() => { if (img && box.current) { st.v = null; draw(); } }, [focus, !!img]);
  useEffect(() => {
    const ro = new ResizeObserver(draw); ro.observe(box.current!); const c = ref.current!;
    const wheel = (e: WheelEvent) => { e.preventDefault(); const v = st.v; if (!v) return; if (e.ctrlKey || e.metaKey) zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY / 120)); else { v.x += e.deltaX; v.y += e.deltaY; } draw(); };
    const key = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return;
      if (e.code === 'Space') { st.space = e.type === 'keydown'; e.preventDefault(); return; } if (e.type === 'keyup') return;
      const mod = e.metaKey || e.ctrlKey, t = TOOLS.find(x => x[2] === e.key.toLowerCase());
      if (mod && e.key === 'c' && st.sel) { ui.clip = cut(st.sel); toast('Copied. Paste into any picture.'); } else if (mod && e.key === 'v' && ui.clip) paste(); else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && st.sel) { const s = st.sel; edit(() => g2().clearRect(s.x, s.y, s.w, s.h)); } else if (!mod && t) { ui.tool = t[0]; refresh(); } else if (e.key === 'Escape') { st.sel = null; draw(); }
    };
    c.addEventListener('wheel', wheel, { passive: false }); addEventListener('keydown', key); addEventListener('keyup', key);
    return () => { ro.disconnect(); c.removeEventListener('wheel', wheel); removeEventListener('keydown', key); removeEventListener('keyup', key); };
  }, [img]);
  const zoomAt = (px: number, py: number, k: number) => { const v = st.v!, z = Math.max(.5, Math.min(48, v.z * k)), f = z / v.z; v.x = (v.x + px) * f - px; v.y = (v.y + py) * f - py; v.z = z; };
  const snap = () => g2().getImageData(0, 0, img!.width, img!.height);
  /** Remembers only the part that changed, because whole copies of a large picture would fill the memory. */
  const commit = (before: ImageData) => {
    const after = snap(), a = new Uint32Array(before.data.buffer), b = new Uint32Array(after.data.buffer), W = after.width; let x0 = W, y0 = after.height, x1 = -1, y1 = -1;
    for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) { const x = i % W, y = (i - x) / W; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; } if (x1 < 0) return;
    const w = x1 - x0 + 1, h = y1 - y0 + 1, part = (from: Uint32Array) => { const d = new ImageData(w, h), px = new Uint32Array(d.data.buffer); for (let y = 0; y < h; y++) px.set(from.subarray((y0 + y) * W + x0, (y0 + y) * W + x0 + w), y * w); return d; };
    const was = part(a), now = part(b), put = (d: ImageData) => { getImage(asset)!.getContext('2d', { willReadFrequently: true })!.putImageData(d, x0, y0); markPainted(asset); }; record(`art:${asset}`, { undo: () => put(was), redo: () => put(now) }); markPainted(asset);
  };
  const edit = (f: () => void) => { const b = snap(); f(); commit(b); draw(); };
  const cut = (s: Box) => { const c = newCanvas(s.w, s.h); c.getContext('2d')!.drawImage(img!, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h); return c; };
  const paste = () => { const v = st.v!, b = box.current!, c = ui.clip!, grid = ui.grid || 1, near = st.sel ?? { x: Math.max(0, Math.round((v.x + b.clientWidth / 2) / v.z / grid) * grid), y: Math.max(0, Math.round((v.y + b.clientHeight / 2) / v.z / grid) * grid) }; const x = Math.min(near.x, Math.max(0, img!.width - c.width)), y = Math.min(near.y, Math.max(0, img!.height - c.height)); edit(() => g2().drawImage(c, x, y)); st.sel = { x, y, w: c.width, h: c.height }; ui.tool = 'select'; refresh(); };
  /** Mirrors or turns the selected piece, or the whole picture when nothing is selected. */
  const turn = (how: 'mirror' | 'flip' | 'turn') => {
    if (!img) return; const s = st.sel ?? focus ?? { x: 0, y: 0, w: img.width, h: img.height }, [w, h] = how === 'turn' ? [s.h, s.w] : [s.w, s.h]; if (s.x < 0 || s.y < 0 || s.x + w > img.width || s.y + h > img.height) return toast(how === 'turn' ? "There isn't room to turn that here. Select a square piece." : 'Move the piece inside the picture first.');
    const piece = cut(s), c = newCanvas(w, h), g = c.getContext('2d')!; if (how === 'mirror') { g.translate(w, 0); g.scale(-1, 1); } else if (how === 'flip') { g.translate(0, h); g.scale(1, -1); } else { g.translate(w, 0); g.rotate(Math.PI / 2); } g.imageSmoothingEnabled = false; g.drawImage(piece, 0, 0);
    edit(() => { g2().clearRect(s.x, s.y, s.w, s.h); g2().clearRect(s.x, s.y, w, h); g2().drawImage(c, s.x, s.y); }); if (st.sel) st.sel = { ...s, w, h }; refresh();
  };
  const save = () => img!.toBlob(b => { if (!b) return toast('That picture could not be saved.'); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${asset.split('/').pop()!.replace(`${MOD}_`, '')}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); }, 'image/png');
  /** Brings in a picture file. One that is exactly as large as the picture or the selection takes its place, so art can go to another program and back. */
  const bring = async (f: File | undefined) => {
    if (!f || !img) return; let b: ImageBitmap; try { b = await createImageBitmap(f); } catch { return toast('That file could not be read as a picture.'); } if (b.width > 4096 || b.height > 4096) return toast('That picture is too large. Use one up to 4096 pixels wide and tall.');
    const c = newCanvas(b.width, b.height); c.getContext('2d')!.drawImage(b, 0, 0); const at = [st.sel, focus, { x: 0, y: 0, w: img.width, h: img.height }].find(q => q?.w === c.width && q.h === c.height);
    if (at) return edit(() => { g2().clearRect(at.x, at.y, at.w, at.h); g2().drawImage(c, at.x, at.y); }); ui.clip = c; if (focus) st.sel = focus; paste();
  };
  const dot = (x: number, y: number) => { const g = g2(), o = Math.floor((ui.size - 1) / 2), s = st.sel; let q = { x: x - o, y: y - o, w: ui.size, h: ui.size }; if (s) { const x2 = Math.max(q.x, s.x), y2 = Math.max(q.y, s.y); q = { x: x2, y: y2, w: Math.min(q.x + q.w, s.x + s.w) - x2, h: Math.min(q.y + q.h, s.y + s.h) - y2 }; if (q.w <= 0 || q.h <= 0) return; } g.clearRect(q.x, q.y, q.w, q.h); if (ui.tool !== 'eraser') { g.globalAlpha = ui.alpha / 255; g.fillStyle = ui.color; g.fillRect(q.x, q.y, q.w, q.h); g.globalAlpha = 1; } };
  const shape = (a: { x: number; y: number }, b: { x: number; y: number }, f: (x: number, y: number) => void) => { if (ui.tool === 'rect') { for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) { f(x, a.y); f(x, b.y); } for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) { f(a.x, y); f(b.x, y); } } else line(a, b, f); };
  const at = (e: React.PointerEvent) => { const q = ref.current!.getBoundingClientRect(), v = st.v!; return { x: Math.floor((e.clientX - q.left + v.x) / v.z), y: Math.floor((e.clientY - q.top + v.y) / v.z) }; };
  const pick = (h: { x: number; y: number }) => { const d = g2().getImageData(h.x, h.y, 1, 1).data; if (d[3]) { ui.color = hex(d[0], d[1], d[2]); ui.alpha = d[3]; refresh(); } };
  function flood(h: { x: number; y: number }) {
    const d = snap(), W = d.width, s = st.sel ?? { x: 0, y: 0, w: W, h: d.height }, px = new Uint32Array(d.data.buffer), n = parseInt(ui.color.slice(1), 16), to = ((ui.alpha << 24) | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0, from = px[h.y * W + h.x]; if (from === to) return;
    const todo = [h.y * W + h.x]; while (todo.length) { const i = todo.pop()!, x = i % W, y = Math.floor(i / W); if (px[i] !== from || x < s.x || y < s.y || x >= s.x + s.w || y >= s.y + s.h) continue; px[i] = to; if (x) todo.push(i - 1); if (x < W - 1) todo.push(i + 1); if (y) todo.push(i - W); if (y < d.height - 1) todo.push(i + W); }
    edit(() => g2().putImageData(d, 0, 0));
  }
  const down = (e: React.PointerEvent) => {
    if (!img || !st.v) return; ref.current!.setPointerCapture(e.pointerId); const h = at(e), inside = h.x >= 0 && h.y >= 0 && h.x < img.width && h.y < img.height;
    if (e.button === 1 || st.space) { st.down = { ...h, before: null, pan: { cx: e.clientX, cy: e.clientY, ox: st.v.x, oy: st.v.y } }; return; }
    if (e.button === 2 || ui.tool === 'pick' || e.altKey) { if (inside) pick(h); return; } if (ui.tool === 'fill') { if (inside) { remember(); flood(h); } return; }
    const s = st.sel; if (ui.tool === 'select' && s && h.x >= s.x && h.y >= s.y && h.x < s.x + s.w && h.y < s.y + s.h) { const before = snap(), piece = cut(s); g2().clearRect(s.x, s.y, s.w, s.h); st.down = { ...h, before, move: { piece, from: s } }; draw(); return; }
    st.down = { ...h, before: ui.tool === 'select' ? null : snap() }; st.last = h; if (ui.tool === 'pencil' || ui.tool === 'eraser') { remember(); dot(h.x, h.y); } if (ui.tool === 'select') st.sel = null; draw();
  };
  const move = (e: React.PointerEvent) => {
    if (!st.v) return; const h = at(e), d = st.down; st.hover = h;
    if (d?.pan) { st.v.x = d.pan.ox - (e.clientX - d.pan.cx); st.v.y = d.pan.oy - (e.clientY - d.pan.cy); } else if (d?.move) st.sel = { ...d.move.from, x: d.move.from.x + h.x - d.x, y: d.move.from.y + h.y - d.y };
    else if (d && (ui.tool === 'pencil' || ui.tool === 'eraser')) { line(st.last, h, dot); st.last = h; } else if (d && ui.tool === 'select') { const on = (v: number, most: number) => Math.max(0, Math.min(most - 1, v)), a = on(d.x, img!.width), b = on(h.x, img!.width), p = on(d.y, img!.height), q = on(h.y, img!.height); st.sel = { x: Math.min(a, b), y: Math.min(p, q), w: Math.abs(a - b) + 1, h: Math.abs(p - q) + 1 }; }
    draw();
  };
  const up = (e: React.PointerEvent) => { const d = st.down; st.down = null; if (!d) return; if (d.move) g2().drawImage(d.move.piece, st.sel!.x, st.sel!.y); else if (ui.tool === 'line' || ui.tool === 'rect') { remember(); shape(d, at(e), dot); } if (d.before) commit(d.before); draw(); };
  const remember = () => { if (ui.tool !== 'eraser' && !ui.recent.includes(ui.color)) { ui.recent = [ui.color, ...ui.recent].slice(0, 20); refresh(); } };
  const palette = useMemo(() => { if (!img) return []; const f = focus ?? { x: 0, y: 0, w: img.width, h: img.height }, d = g2().getImageData(f.x, f.y, f.w, f.h).data, c = new Map<number, number>(); for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { const k = d[i] << 16 | d[i + 1] << 8 | d[i + 2]; c.set(k, (c.get(k) ?? 0) + 1); } return [...c].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k]) => '#' + k.toString(16).padStart(6, '0')).sort((a, b) => lum(a) - lum(b)); }, [img, focus]);
  const swatches = (l: string[]) => <div className="swatches">{l.map(c => <button key={c} aria-label={c} title={c} className={c === ui.color ? 'on' : ''} style={{ background: c }} onClick={() => { ui.color = c; ui.alpha = 255; if (ui.tool === 'eraser' || ui.tool === 'pick') ui.tool = 'pencil'; refresh(); }} />)}</div>;
  const own = S.project!.textures[asset];
  const resize = async () => { const s = await ask({ title: 'New size in pixels, as width x height', value: `${img!.width} x ${img!.height}`, ok: 'Change size' }), m = s && /(\d+)\D+(\d+)/.exec(s); if (!m) return; const w = +m[1], h = +m[2]; if (!w || !h || w > 4096 || h > 4096) return toast('Use a size from 1 to 4096 pixels.'); const b = snap(), c = newCanvas(w, h); c.getContext('2d', { willReadFrequently: true })!.putImageData(b, 0, 0); replaceImage(asset, c); bumpImages(); markPainted(asset); const swap = (d: HTMLCanvasElement) => { replaceImage(asset, d); markPainted(asset); }; record(`art:${asset}`, { undo: () => swap(img!), redo: () => swap(c) }); };
  return <><main className="stage">
    <div className="toolbar"><div className="seg">{TOOLS.map(([id, n, k]) => <button key={id} className={ui.tool === id ? 'on' : ''} title={`${n} (${k.toUpperCase()})`} onClick={() => { ui.tool = id; refresh(); }}>{n}</button>)}</div>
      <label>Brush<select value={ui.size} onChange={e => { ui.size = +e.target.value; refresh(); }}>{[1, 2, 3, 4, 6, 8].map(s => <option key={s} value={s}>{s} px</option>)}</select></label><label>Grid<select value={ui.grid} onChange={e => { ui.grid = +e.target.value; refresh(); }}><option value={0}>Off</option><option value={8}>8 px</option><option value={16}>16 px</option><option value={32}>32 px</option><option value={64}>64 px</option></select></label>
      <div className="seg"><button title="Mirror the selection, or the whole picture, left to right" onClick={() => turn('mirror')}>Mirror</button><button title="Flip it upside down" onClick={() => turn('flip')}>Flip</button><button title="Turn it a quarter to the right" onClick={() => turn('turn')}>Turn</button></div>
      {focus && <button className="ghost" onClick={() => { S.art = { asset, focus: null }; notify(); }}>Show whole picture</button>}</div>
    <div className="canvas" ref={box} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void bring(e.dataTransfer.files[0]); }}><canvas ref={ref} data-testid="art" style={{ cursor: 'crosshair' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => { st.hover = null; draw(); }} onContextMenu={e => e.preventDefault()} /></div>
    <div className="statusbar"><span>{asset.replace(`${MOD}/`, '').replace(`${MOD}_`, '')}, {img?.width} × {img?.height} pixels</span><span>Hold Space to move around. Pinch or Ctrl-scroll to zoom. Right-click picks a colour.</span></div></main>
    <aside className="side"><section className="palette"><div className="scroll"><h4>Colour</h4><div className="colour"><input type="color" aria-label="Colour" value={ui.color} onChange={e => { ui.color = e.target.value; refresh(); }} /><input aria-label="Colour code" value={ui.color} onChange={e => { if (/^#[0-9a-f]{6}$/i.test(e.target.value)) { ui.color = e.target.value.toLowerCase(); refresh(); } }} /></div><label className="field">Opacity<input type="range" min={1} max={255} value={ui.alpha} onChange={e => { ui.alpha = +e.target.value; refresh(); }} /></label>
      <h4>Recent</h4>{swatches(ui.recent)}<h4>In this picture</h4>{swatches(palette)}
      <h4>Picture</h4><div className="split"><button onClick={save} disabled={!img}>Save as PNG</button><button onClick={() => file.current!.click()}>Open a PNG</button></div><input ref={file} type="file" accept="image/*" hidden onChange={e => { void bring(e.target.files?.[0]); e.target.value = ''; }} /><button onClick={resize}>Change size</button>{own && <button className="danger" onClick={async () => { if (await ask({ title: own.isNew ? 'Delete this picture?' : 'Put the original picture back?', body: "This can't be undone.", ok: own.isNew ? 'Delete picture' : 'Put it back', danger: true }) !== null) { revertTexture(asset); if (own.isNew) S.art = { asset: 'Maps/springobjects', focus: null }; notify(); } }}>{own.isNew ? 'Delete picture' : 'Put the original back'}</button>}
      <p className="note">Drop a PNG onto the picture to paste it in. One of the same size replaces it, so you can draw in another program and bring it back. {!own?.isNew && 'Only the squares you change are added to your mod.'}</p></div></section></aside></>;
}
const lum = (c: string) => { const n = parseInt(c.slice(1), 16); return (n >> 16) * .3 + (n >> 8 & 255) * .59 + (n & 255) * .11; };
function line(a: { x: number; y: number }, b: { x: number; y: number }, f: (x: number, y: number) => void) { let { x, y } = a; const dx = Math.abs(b.x - x), dy = -Math.abs(b.y - y), sx = x < b.x ? 1 : -1, sy = y < b.y ? 1 : -1; let e = dx + dy; for (;;) { f(x, y); if (x === b.x && y === b.y) break; const t = 2 * e; if (t >= dy) { e += dy; x += sx; } if (t <= dx) { e += dx; y += sy; } } }
