import { useEffect, useRef, useState } from 'react';
import type { JsonObject, MapDoc } from '../shared/model.ts';
import { MOD, slug } from '../shared/model.ts';
import { SOUNDS } from '../shared/blueprints.ts';
import { DIRS, EMOTES, MUSIC, RULES, SCENE_CARDS, arrive, choiceRaw, command, fromCard, isWhole, line, opening, parseChoice, parseScene, perform, type Choice, ruleOf, ruleRaw, sceneKey, sceneScript, stageAt, words, type Line, type Scene, type SceneArg, type SceneCard, type Stage } from '../shared/scenes.ts';
import { spaced, S, ask, entry, getImage, getMap, icon, itemInfo, keys, loadData, mapOf, mapTitle, newCanvas, notify, original, pretty, record, setEntry, text, toast, useStore } from './store.ts';
import { Renderer, T, blocked } from './mapengine.ts';
import { Choose, DAYS, ItemPick, SEASONS, TIMES, WEATHER, letters, people, places } from './pickers.tsx';
import { Dialog, Search } from './ui.tsx';

const table = (place: string) => `Data/Events/${place}`;
/** Saves a scene. Its conditions are part of its key, so a change there moves the entry; undo puts both back. */
function putScene(place: string, was: string, s: Scene) {
  const key = sceneKey(s), a = table(place), before = entry(a, was), script = sceneScript(s), free = (k: string) => original(a)?.[k] !== undefined ? null : undefined;
  if (key !== was && entry(a, key) !== undefined) return toast('Another cutscene already uses that ID.');
  const go = () => { if (key !== was) setEntry(a, was, free(was), 'scene-parts'); setEntry(a, key, script, 'scene-parts'); S.scene = { place, key }; notify(); };
  const back = () => { if (key !== was) setEntry(a, key, original(a)?.[key] !== undefined ? null : undefined, 'scene-parts'); setEntry(a, was, before, 'scene-parts'); S.scene = { place, key: was }; notify(); };
  go(); record('scenes', { undo: back, redo: go });
}

export function SceneView() {
  useStore(); const [q, setQ] = useState(''), [make, setMake] = useState(false), at = S.scene, place = at?.place ?? 'Town', [browse, setBrowse] = useState(place), [cur, setCur] = useState(0), [tab, setTab] = useState<'steps' | 'setup'>('steps'), [playing, setPlaying] = useState(false), [follow, setFollow] = useState(true);
  useEffect(() => { void loadData(table(browse)); }, [browse]); useEffect(() => { void loadData(table(place)); void loadData('Data/mail'); }, [place]); useEffect(() => { setCur(0); setPlaying(false); }, [at?.place, at?.key.split('/')[0]]);
  const raw = at ? entry(table(at.place), at.key) : undefined, parsed = useRef<{ raw: unknown; key: string; scene: Scene } | null>(null);
  // keep line numbers steady between renders, so a text box doesn't lose focus while typing
  if (typeof raw === 'string' && at && (parsed.current?.raw !== raw || parsed.current.key !== at.key)) { const old = parsed.current, s = parseScene(at.key, raw); if (old && old.key.split('/')[0] === s.id) s.lines.forEach((l, i) => { const o = old.scene.lines[i]; if (o && (o.raw === l.raw || old.scene.lines.length === s.lines.length)) l.id = o.id; }); parsed.current = { raw, key: at.key, scene: s }; }
  const scene = typeof raw === 'string' && at ? parsed.current!.scene : null, set = (v: Partial<Scene>) => { if (scene && at) { setPlaying(false); putScene(at.place, at.key, { ...scene, ...v }); } };
  const mine = Object.entries(S.project!.data).filter(([a]) => a.startsWith('Data/Events/')).flatMap(([a, e]) => Object.entries(e).filter(([, v]) => typeof v === 'string' && isWhole(v)).map(([k]) => ({ place: a.slice(12), key: k })));
  const there = keys(table(browse)).filter(k => { const v = entry(table(browse), k); return typeof v === 'string' && isWhole(v) && !mine.some(m => m.place === browse && m.key === k); });
  const cast = (k: string, p: string) => parseScene(k, entry(table(p), k) as string).actors.filter(a => a.name !== 'farmer').map(a => a.name).slice(0, 4).join(', ') || 'Farmer alone';
  const insert = (l: Line[]) => { if (!scene) return; const end = scene.lines.findIndex(x => /^end\b/.test(x.raw)), i = cur || (end < 0 ? scene.lines.length : end); set({ lines: [...scene.lines.slice(0, i), ...l, ...scene.lines.slice(i)] }); setCur(i + l.length); };
  return <div className="world data">
    <nav className="list"><button className="primary" onClick={() => setMake(true)}>New cutscene</button><div className="scroll">
      {mine.length > 0 && <details open><summary>In this mod<span>{mine.length}</span></summary>{mine.map(m => <button key={m.place + m.key} className={'row' + (at?.key === m.key && at.place === m.place ? ' on' : '')} onClick={() => { S.scene = m; notify(); }}><span>{/^\d+$/.test(m.key.split('/')[0]) ? cast(m.key, m.place) : spaced(pretty(m.key.split('/')[0]))}</span><small>{mapTitle(mapOf(m.place) ?? m.place)}</small></button>)}</details>}
      <details open><summary>The game's own</summary><Choose label="Place" value={browse} onChange={setBrowse} list={places().filter(([k]) => S.index.data[table(k)])} /><Search value={q} onChange={setQ} placeholder="Find by character" />{there.filter(k => (cast(k, browse) + k).toLowerCase().includes(q.toLowerCase())).map(k => <button key={k} className={'row' + (at?.key === k && at.place === browse ? ' on' : '')} title={k} onClick={() => { S.scene = { place: browse, key: k }; notify(); }}><span>{cast(k, browse)}</span><small>{k.split('/')[0]}</small></button>)}</details></div></nav>
    {scene && at ? <>
      <Stageboard key={at.place + scene.id} scene={scene} place={at.place} cur={cur} setCur={setCur} playing={playing} setPlaying={setPlaying} follow={follow} setFollow={setFollow} set={set} insert={insert} />
      <aside className="side wide"><section className="palette"><div className="tabs two"><button className={tab === 'steps' ? 'on' : ''} onClick={() => setTab('steps')}>What happens</button><button className={tab === 'setup' ? 'on' : ''} onClick={() => setTab('setup')}>Start and cast</button></div>
        {tab === 'steps' ? <Lines scene={scene} cur={cur} setCur={i => { setPlaying(false); setCur(i); }} set={set} insert={insert} /> : <Setup scene={scene} place={at.place} set={set} />}
        {(changedHere(at) && <div className="split"><button className="danger" onClick={async () => { const own = original(table(at.place))?.[at.key] === undefined; if (await ask({ title: own ? 'Delete this cutscene?' : 'Put the original cutscene back?', ok: own ? 'Delete cutscene' : 'Put it back', danger: true }) !== null) { setEntry(table(at.place), at.key, undefined, 'scenes'); if (own) S.scene = null; notify(); } }}>{original(table(at.place))?.[at.key] === undefined ? 'Delete this cutscene' : 'Put the original back'}</button></div>)}
      </section></aside></> : <div className="empty">{at && raw === undefined ? 'Opening…' : 'Choose a cutscene on the left, or make a new one.'}</div>}
    {make && <NewScene close={() => setMake(false)} />}
    <datalist id="sounds">{SOUNDS.map(s => <option key={s} value={s} />)}</datalist><datalist id="music">{MUSIC.map(s => <option key={s} value={s} />)}</datalist>
  </div>;
}
const changedHere = (at: { place: string; key: string }) => at.key in (S.project!.data[table(at.place)] ?? {});

// --- the stage ---
const farmerParts = new Map<string, HTMLCanvasElement>();
function farmerPic(dir: number, step: number): { img: HTMLCanvasElement; flip: boolean } | null {
  const row = dir === 0 ? 2 : dir === 2 ? 0 : 1, frame = [0, 1, 0, 2][step % 4], key = `${row},${frame}`, hit = farmerParts.get(key); if (hit) return { img: hit, flip: dir === 3 };
  const [base, pants, shirt, hair] = ['farmer_base', 'pants', 'shirts', 'hairstyles'].map(n => getImage(`Characters/Farmer/${n}`)); if (!base || !pants || !shirt || !hair) return null;
  const c = newCanvas(16, 32), g = c.getContext('2d')!, x = frame * 16, y = row * 64, tint = (src: HTMLCanvasElement, sx: number, sy: number, w: number, h: number, dx: number, dy: number, colour: string) => { const q = newCanvas(w, h), k = q.getContext('2d')!; k.drawImage(src, sx, sy, w, h, 0, 0, w, h); k.globalCompositeOperation = 'multiply'; k.fillStyle = colour; k.fillRect(0, 0, w, h); k.globalCompositeOperation = 'destination-in'; k.drawImage(src, sx, sy, w, h, 0, 0, w, h); g.drawImage(q, dx, dy); };
  const bob = frame ? 1 : 0;
  g.drawImage(base, x, y, 16, 32, 0, 0, 16, 32); tint(pants, x, y, 16, 32, 0, 0, '#4a63b8'); g.drawImage(shirt, 0, [0, 8, 24][row], 8, 8, 4, 15 - (bob ? 0 : 0), 8, 8); tint(hair, 0, row * 32, 16, 32, 0, 1 - bob + bob, '#8a4b25'); g.drawImage(base, x + 96, y, 16, 32, 0, 0, 16, 32);
  farmerParts.set(key, c); return { img: c, flip: dir === 3 };
}
export function Stageboard({ scene, place, cur, setCur, playing, setPlaying, follow, setFollow, set, insert, still: fixed }: { /** Only the opening matters, as at a festival. */ still?: string; scene: Scene; place: string; cur: number; setCur: (n: number) => void; playing: boolean; setPlaying: (b: boolean) => void; follow: boolean; setFollow: (b: boolean) => void; set: (v: Partial<Scene>) => void; insert: (l: Line[]) => void }) {
  const box = useRef<HTMLDivElement>(null), ref = useRef<HTMLCanvasElement>(null), still = stageAt(scene, place, cur), live = useRef<Stage | null>(null), st = useRef({ x: 0, y: 0, zoom: 2, ready: '', drag: null as null | { who?: string; px: number; py: number; ox: number; oy: number }, hover: { x: 0, y: 0 } }).current;
  const stage = () => playing && live.current ? live.current : still, engine = useRef<Renderer | null>(null), frame = useRef(0), latest = useRef(paint); latest.current = paint;
  const draw = () => { cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(() => latest.current()); };
  engine.current ??= new Renderer(draw);
  const docOf = (s: Stage) => { const m = s.map ? `Maps/${s.map}` : mapOf(s.place); return m && (S.index.maps[m] || S.project!.maps.includes(m)) ? getMap(m) : null; }, doc = docOf(stage()), [asking, setAsking] = useState<{ choice: Choice; pick: (i: number) => void } | null>(null);
  const centre = (x: number, y: number) => { const b = box.current!; st.x = (x + .5) * T * st.zoom - b.clientWidth / 2; st.y = (y + .5) * T * st.zoom - b.clientHeight / 2; };
  function paint() {
    const c = ref.current, b = box.current; if (!c || !b) return; const s = stage(), d: MapDoc | null = docOf(s), r = devicePixelRatio || 1, W = b.clientWidth, H = b.clientHeight;
    if (c.width !== Math.round(W * r) || c.height !== Math.round(H * r)) { c.width = Math.round(W * r); c.height = Math.round(H * r); }
    const g = c.getContext('2d')!; g.setTransform(r, 0, 0, r, 0, 0); g.fillStyle = '#12110f'; g.fillRect(0, 0, W, H); if (!d) return;
    const seen = s.camera.x > -100, look = seen ? s.camera : Object.values(s.actors).find(p => p.x >= 0) ?? { x: d.w / 2, y: d.h / 2 };
    if (st.ready !== `${s.place} ${s.map}`) { centre(look.x, look.y); st.ready = `${s.place} ${s.map}`; } else if (playing && follow && seen) centre(s.camera.x, s.camera.y);
    const size = T * st.zoom, X = (x: number) => x * size - st.x, Y = (y: number) => y * size - st.y;
    engine.current!.draw(g, d, st, new Set(['Front', 'AlwaysFront']), null); g.imageSmoothingEnabled = false;
    for (const i of s.items) { const it = itemInfo(/^\(/.test(i.item) ? i.item : `(O)${i.item}`)?.icon, img = it && getImage(it.texture); if (it && img) g.drawImage(img, it.x, it.y, it.w, it.h, X(i.x), Y(i.y + 1) - it.h * st.zoom, it.w * st.zoom, it.h * st.zoom); }
    const now = performance.now();
    for (const [name, p] of Object.entries(s.actors).sort((a, b) => a[1].y - b[1].y)) {
      const drag = st.drag?.who === name ? st.hover : p, jig = s.shake === name && playing ? Math.sin(now / 25) * 2 : 0, step = p.walk ? Math.floor(now / 150) % 4 : 0; let w = 16, h = 32;
      const put = (img: HTMLCanvasElement, sx: number, sy: number, flip = false) => { const k = st.zoom, x = X(drag.x) + (size - w * k) / 2 + jig, y = Y(drag.y + 1) - h * k; g.save(); if (flip) { g.translate(x + w * k, y); g.scale(-1, 1); g.drawImage(img, sx, sy, w, h, 0, 0, w * k, h * k); } else g.drawImage(img, sx, sy, w, h, x, y, w * k, h * k); g.restore(); };
      if (/^farmer\d*$/.test(name)) { const f = farmerPic(p.dir, step); if (f) put(f.img, 0, 0, f.flip); }
      else { const ic = icon('Data/Characters', name) ?? null, img = ic && getImage(ic.texture); if (ic && img) { w = ic.w; h = ic.h; const cols = Math.max(1, Math.floor(img.width / w)), i = p.frame ?? [2, 1, 0, 3][p.dir] * 4 + step; put(img, i % cols * w, Math.floor(i / cols) * h); } else { g.fillStyle = 'rgba(180,120,220,.7)'; g.fillRect(X(drag.x) + 3, Y(drag.y) - size / 2, size - 6, size * 1.5); } }
      if (!playing) label(g, name === 'farmer' ? 'Farmer' : name, X(drag.x) + size / 2, Y(drag.y + 1) + 2);
    }
    engine.current!.draw(g, d, st, new Set(['Back', 'Buildings', 'Paths', ...d.layers.map(l => l.id).filter(l => /^(Back|Buildings)/.test(l))]), null);
    if (!playing && seen) { const q = st.drag?.who === '@camera' ? st.hover : s.camera; g.setLineDash([6, 5]); g.strokeStyle = 'rgba(156,203,255,.8)'; g.lineWidth = 1.5; g.strokeRect(X(q.x + .5) - 10 * size, Y(q.y + .5) - 5.6 * size, 20 * size, 11.2 * size); g.setLineDash([]); g.fillStyle = '#28527f'; g.beginPath(); g.arc(X(q.x + .5), Y(q.y + .5), 9, 0, 7); g.fill(); g.fillStyle = '#fff'; g.font = '600 10px system-ui'; g.textAlign = 'center'; g.fillText('◎', X(q.x + .5), Y(q.y + .5) + 3.5); g.textAlign = 'left'; }
    if (s.emote) { const p = s.actors[s.emote.who], img = getImage('TileSheets/emotes'); if (p && img) g.drawImage(img, 48, Math.floor(s.emote.id / 4) * 16, 16, 16, X(p.x), Y(p.y - 2) - size * .3, size, size); }
    if (s.dark) { g.fillStyle = `rgba(0,0,0,${playing ? .94 : .6})`; g.fillRect(0, 0, W, H); }
    if (s.talk) speech(g, s.talk, W, H, s, X, Y, size); else if (s.ask) speech(g, { text: playing ? s.ask.question : `${s.ask.question}   ${s.ask.answers.map(q => `[${q.text}]`).join('  ')}` }, W, H, s, X, Y, size);
    if (playing) draw();
  }
  useEffect(draw);
  useEffect(() => {
    const ro = new ResizeObserver(draw); ro.observe(box.current!); const c = ref.current!, wheel = (e: WheelEvent) => { e.preventDefault(); if (e.ctrlKey || e.metaKey) { const z = Math.max(.5, Math.min(6, st.zoom * Math.exp(-e.deltaY / 120))), f = z / st.zoom; st.x = (st.x + e.offsetX) * f - e.offsetX; st.y = (st.y + e.offsetY) * f - e.offsetY; st.zoom = z; } else { st.x += e.deltaX; st.y += e.deltaY; } draw(); };
    c.addEventListener('wheel', wheel, { passive: false }); return () => { ro.disconnect(); c.removeEventListener('wheel', wheel); cancelAnimationFrame(frame.current); };
  }, []);
  // plays the lines one after another, walking people between tiles as it goes
  useEffect(() => {
    if (!playing) { live.current = null; return; }
    const from = cur >= scene.lines.length ? 0 : cur, s = live.current = from ? stageAt(scene, place, from) : opening(scene, place); let i = from, until = 0, id = 0, hold = false; const script = scene.lines.map((l, n) => ({ raw: l.raw, n })); const walks: { m: ReturnType<typeof perform>['moves'][number]; t0: number; x: number; y: number }[] = [];
    const tick = () => {
      const now = performance.now();
      for (let n = walks.length - 1; n >= 0; n--) { const w = walks[n], p = s.actors[w.m.who], k = w.m.ms ? Math.min(1, (now - w.t0) / w.m.ms) : 1; if (!p) { walks.splice(n, 1); continue; } p.walk = 1; p.dir = Math.abs(w.m.dx) > Math.abs(w.m.dy) ? (w.m.dx > 0 ? 1 : 3) : w.m.dy > 0 ? 2 : 0; p.x = w.x + w.m.dx * k; p.y = w.y + w.m.dy * k; if (k === 1) { p.x = w.x; p.y = w.y; arrive(s, w.m); walks.splice(n, 1); } }
      while (!hold && now >= until && !s.over) { if (i >= script.length) { s.over = true; break; } const step = script[i++], r = perform(s, step.raw); setCur(step.n + 1); if (s.ask) { const choice = s.ask, at = i; hold = true; setAsking({ choice, pick: k => { script.splice(at, 0, ...choice.answers[k].lines.map(raw => ({ raw, n: step.n }))); setAsking(null); hold = false; } }); } for (const m of r.moves) { const p = s.actors[m.who]; if (p) walks.push({ m, t0: now, x: p.x, y: p.y }); } until = now + r.ms; if (r.ms) break; }
      if (s.over && now >= until) { setPlaying(false); return; } id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick); draw(); return () => { cancelAnimationFrame(id); setAsking(null); };
  }, [playing]);
  const tile = (e: React.PointerEvent) => { const q = ref.current!.getBoundingClientRect(), z = T * st.zoom; return { x: Math.floor((e.clientX - q.left + st.x) / z), y: Math.floor((e.clientY - q.top + st.y) / z) }; };
  const dropped = (who: string, h: { x: number; y: number }) => {
    if (who === '@camera') { if (!cur) set({ camera: h }); else insert([line(`viewport ${h.x} ${h.y}`)]); return; }
    const p = still.actors[who], dx = h.x - p.x, dy = h.y - p.y; if (!dx && !dy) return;
    if (!cur) { set({ actors: scene.actors.map(a => a.name === who ? { ...a, x: h.x, y: h.y } : a) }); return; }
    // people walk in straight lines, so a diagonal becomes two walks
    insert([...(dx ? [line(command(['move', who, String(dx), '0', dx > 0 ? '1' : '3']))] : []), ...(dy ? [line(command(['move', who, '0', String(dy), dy > 0 ? '2' : '0']))] : [])]);
  };
  return <main className="stage"><div className="toolbar">{fixed ? <span className="hint">{fixed}</span> : <><button className="primary" onClick={() => { if (!playing && cur >= scene.lines.length) setCur(0); setPlaying(!playing); }}>{playing ? 'Stop' : 'Play'}</button><button disabled={playing || !cur} onClick={() => setCur(0)}>Back to start</button><span className="hint">{playing ? 'Playing. Speech moves on by itself here; in the game the player clicks.' : cur ? 'Drag someone to make them walk there next. Drag the blue dot to move the camera.' : 'This is the opening. Drag people and the blue camera dot to set where they start.'}</span></>}</div>
    <div className="canvas" ref={box}><canvas ref={ref} data-testid="stage"
      onPointerDown={e => { if (playing) return; ref.current!.setPointerCapture(e.pointerId); const h = tile(e), who = Object.entries(still.actors).find(([, p]) => p.x === h.x && (p.y === h.y || p.y - 1 === h.y))?.[0] ?? (still.camera.x === h.x && still.camera.y === h.y ? '@camera' : undefined); st.hover = who && who !== '@camera' ? still.actors[who] : h; st.drag = { who, px: e.clientX, py: e.clientY, ox: st.x, oy: st.y }; }}
      onPointerCancel={() => { st.drag = null; draw(); }} onPointerMove={e => { if (!st.drag) return; if (st.drag.who) st.hover = tile(e); else { st.x = st.drag.ox - (e.clientX - st.drag.px); st.y = st.drag.oy - (e.clientY - st.drag.py); } draw(); }}
      onPointerUp={e => { const d = st.drag; st.drag = null; if (!d?.who) return; const h = tile(e), far = Math.abs(e.clientX - d.px) + Math.abs(e.clientY - d.py) > 6; if (!far) { draw(); return; } if (d.who !== '@camera' && doc && (h.x < 0 || h.y < 0 || h.x >= doc.w || h.y >= doc.h || blocked(doc, h.x, h.y))) toast("That tile is blocked, so they may look stuck there. It still works in a cutscene."); dropped(d.who, h); }} />{asking && <div className="answers">{asking.choice.answers.map((q, n) => <button key={n} className="primary" onClick={() => asking.pick(n)}>{q.text}</button>)}</div>}</div>
    <div className="statusbar">{!fixed && <><label><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} />Follow the camera</label><span>{cur ? `After step ${cur} of ${scene.lines.length}` : 'Opening'}</span></>}<span id="coords">{mapTitle(mapOf(stage().place) ?? stage().place)}</span></div></main>;
}
function label(g: CanvasRenderingContext2D, s: string, x: number, y: number) { g.font = '600 11px system-ui'; const w = g.measureText(s).width + 8; g.fillStyle = 'rgba(30,26,20,.8)'; g.fillRect(x - w / 2, y, w, 15); g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText(s, x, y + 11.5); g.textAlign = 'left'; }
function speech(g: CanvasRenderingContext2D, t: NonNullable<Stage['talk']>, W: number, H: number, s: Stage, X: (n: number) => number, Y: (n: number) => number, size: number) {
  const clean = text(t.text).replace(/#\$b#/g, '  ').replace(/\$[a-z0-9]+/gi, '').replace(/@/g, 'Farmer'), p = t.who ? s.actors[t.who] : undefined; g.font = '600 15px system-ui';
  const lines: string[] = [], wide = Math.min(W - 60, t.head ? 260 : 620); let l = ''; for (const w of clean.split(/\s+/)) { if (l && g.measureText(l + ' ' + w).width > wide - 32) { lines.push(l); l = w; } else l = l ? l + ' ' + w : w; } lines.push(l);
  const h = lines.length * 21 + (t.who && !t.head ? 44 : 24), w = t.head ? Math.max(...lines.map(q => g.measureText(q).width)) + 28 : wide, x = t.head && p ? X(p.x) + size / 2 - w / 2 : (W - w) / 2, y = t.head && p ? Y(p.y - 1) - h - 6 : H - h - 18;
  g.fillStyle = '#8a4a1d'; g.fillRect(x - 3, y - 3, w + 6, h + 6); g.fillStyle = '#f2c88b'; g.fillRect(x, y, w, h); let ty = y + 24; if (t.who && !t.head) { g.fillStyle = '#8a4a1d'; g.fillText(t.who, x + 16, ty); ty += 22; } g.fillStyle = '#4a2412'; lines.forEach((q, i) => g.fillText(q, x + (t.head ? 14 : 16), ty + i * 21 - (t.head ? 4 : 0)));
}

// --- the list of steps ---
function Lines({ scene, cur, setCur, set, insert }: { scene: Scene; cur: number; setCur: (n: number) => void; set: (v: Partial<Scene>) => void; insert: (l: Line[]) => void }) {
  const [q, setQ] = useState(''), drag = useRef<number | null>(null), list = useRef<HTMLDivElement>(null), who = scene.actors.find(a => a.name !== 'farmer')?.name ?? 'farmer';
  useEffect(() => { list.current?.querySelector('.line.on')?.scrollIntoView({ block: 'nearest' }); }, [cur]);
  const edit = (i: number, raw: string) => set({ lines: scene.lines.map((l, n) => n === i ? { ...l, raw } : l) }), move = (from: number, to: number) => { const l = [...scene.lines], [x] = l.splice(from, 1); l.splice(to > from ? to - 1 : to, 0, x); set({ lines: l }); setCur(l.indexOf(x) + 1); };
  const cast = [...new Set([...scene.actors.map(a => a.name), ...scene.lines.flatMap(l => l.raw.startsWith('addTemporaryActor') ? [words(l.raw)[1]] : [])])];
  return <><div className="scroll lines-list" ref={list}><button className={'line opening' + (cur ? '' : ' on')} onClick={() => setCur(0)}>Opening</button>
    {scene.lines.map((l, i) => { const w = words(l.raw), card = SCENE_CARDS.find(c => c.cmd === w[0]), on = cur === i + 1; return <div key={l.id} className={'line' + (on ? ' on' : '')} draggable={!on} onDragStart={e => { drag.current = i; e.dataTransfer.setData('text/plain', 'x'); }} onDragOver={e => { if (drag.current !== null) e.preventDefault(); }} onDrop={e => { e.preventDefault(); if (drag.current !== null) move(drag.current, i); drag.current = null; }}>
      <button className="sum" onClick={() => setCur(i + 1)}><b>{card?.name ?? w[0]}</b><span>{summary(w, card)}</span></button>
      {on && <div className="linebody">{w[0] === 'quickQuestion' ? <Choices raw={l.raw} cast={cast} who={who} onChange={raw => edit(i, raw)} /> : <StepArgs raw={l.raw} cast={cast} onChange={raw => edit(i, raw)} />}
        <div className="split"><button className="ghost" disabled={!i} onClick={() => move(i, i - 1)}>Move up</button><button className="ghost" disabled={i === scene.lines.length - 1} onClick={() => move(i, i + 2)}>Move down</button><button className="danger" onClick={() => { set({ lines: scene.lines.filter((_, n) => n !== i) }); setCur(i); }}>Remove</button></div></div>}</div>; })}</div>
    <div className="adders"><Search value={q} onChange={setQ} placeholder={cur ? 'Add a step after this one' : 'Add a step'} /><div className="scroll">{SCENE_CARDS.filter(c => (c.name + c.cmd).toLowerCase().includes(q.toLowerCase())).map(c => <button key={c.cmd} className="chipbtn" onClick={() => { insert([fromCard(c, who)]); setQ(''); }}>{c.name}</button>)}{q && !SCENE_CARDS.some(c => c.name.toLowerCase().includes(q.toLowerCase())) && <button className="chipbtn" onClick={() => { insert([line(q)]); setQ(''); }}>Add "{q}" as a command</button>}</div></div></>;
}
/** The boxes for one step, or the plain command if the editor doesn't know it. */
function StepArgs({ raw, cast, onChange }: { raw: string; cast: string[]; onChange: (raw: string) => void }) {
  const w = words(raw), card = SCENE_CARDS.find(c => c.cmd === w[0]);
  if (!card || w.length - 1 > card.args.length) return <label className="field">The game's own command<textarea className="code short" spellCheck={false} value={raw} onChange={e => onChange(e.target.value.replace(/\n/g, ' '))} /></label>;
  return <div className="args">{card.args.map((a, n) => <label key={n} className={a.type === 'flag' ? 'check' : 'field' + (a.type === 'text' ? ' wide' : '')}>{a.type !== 'flag' && a.label}<SceneInput type={a.type} label={a.label} cast={cast} value={w[n + 1] ?? (a.type === 'flag' ? 'false' : '')} onChange={v => { const next = [...w]; for (let k = 1; k <= n; k++) next[k] ??= card.args[k - 1].start; next[n + 1] = v; if (a.type === 'flag' && v === 'false') next.length = n + 1; onChange(command(next)); }} />{a.type === 'flag' && a.label}</label>)}</div>;
}
/** A question, its answers, and what happens after each one. */
function Choices({ raw, cast, who, onChange }: { raw: string; cast: string[]; who: string; onChange: (raw: string) => void }) {
  const c = parseChoice(raw), put = (v: Partial<Choice>) => onChange(choiceRaw({ ...c, ...v })), answer = (i: number, v: Partial<Choice['answers'][number]>) => put({ answers: c.answers.map((x, n) => n === i ? { ...x, ...v } : x) }), cards = SCENE_CARDS.filter(x => !/^(quickQuestion|skippable)$/.test(x.cmd));
  return <div className="choices"><label className="field">Question<Draft label="Question" value={c.question} onChange={question => put({ question })} /></label>
    {c.answers.map((x, i) => <div key={i} className="branch"><header><Draft label={`Answer ${i + 1}`} value={x.text} onChange={text => answer(i, { text })} /><button className="x" title="Remove this answer" disabled={c.answers.length < 3} onClick={() => put({ answers: c.answers.filter((_, n) => n !== i) })}>×</button></header>
      {x.lines.map((l, n) => <div key={n} className="bp"><header><b>{SCENE_CARDS.find(q => q.cmd === words(l)[0])?.name ?? words(l)[0]}</b><span className="tools"><button className="x" title="Move up" disabled={!n} onClick={() => answer(i, { lines: x.lines.with(n, x.lines[n - 1]).with(n - 1, l) })}>↑</button><button className="x" title="Move down" disabled={n === x.lines.length - 1} onClick={() => answer(i, { lines: x.lines.with(n, x.lines[n + 1]).with(n + 1, l) })}>↓</button><button className="x" title="Remove" onClick={() => answer(i, { lines: x.lines.filter((_, k) => k !== n) })}>×</button></span></header><StepArgs raw={l} cast={cast} onChange={v => answer(i, { lines: x.lines.with(n, v) })} /></div>)}
      <select aria-label={`Add a step after "${x.text}"`} value="" onChange={e => { const q = cards.find(k => k.cmd === e.target.value); if (q) answer(i, { lines: [...x.lines, fromCard(q, who).raw] }); }}><option value="">{x.lines.length ? 'Then…' : 'If they pick this…'}</option>{cards.map(q => <option key={q.cmd} value={q.cmd}>{q.name}</option>)}</select></div>)}
    {c.answers.length < 4 && <button className="ghost" onClick={() => put({ answers: [...c.answers, { text: 'Maybe', lines: [] }] })}>Add an answer</button>}<p className="note">After an answer's steps, the scene carries on below.</p></div>;
}
/** Text that is tidied when saved, without fighting the person typing it. */
function Draft({ label: l, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) { const [draft, setDraft] = useState<string | null>(null); return <input aria-label={l} value={draft ?? value} onChange={e => { setDraft(e.target.value); onChange(e.target.value); }} onBlur={() => setDraft(null)} />; }
function summary(w: string[], c?: SceneCard) {
  const dir = (v: string) => DIRS.find(d => d[0] === v)?.[1].toLowerCase() ?? '';
  switch (w[0]) {
    case 'speak': case 'textAboveHead': return `${w[1]}: ${text(w[2]).replace(/#\$b#/g, ' ').replace(/\$[a-z0-9]+/gi, '')}`; case 'message': return text(w[1]); case 'emote': return `${w[1]}: ${EMOTES.find(e => e[0] === w[2])?.[1] ?? w[2]}`;
    case 'move': return w.length > 6 ? 'Several people' : `${w[1]} ${[+w[2] ? `${Math.abs(+w[2])} ${+w[2] > 0 ? 'right' : 'left'}` : '', +w[3] ? `${Math.abs(+w[3])} ${+w[3] > 0 ? 'down' : 'up'}` : ''].filter(Boolean).join(', ')}`; case 'faceDirection': return `${w[1]} ${dir(w[2])}`; case 'pause': return `${+w[1] / 1000} s`;
    case 'quickQuestion': { const q = parseChoice(w.join(' ')); return `${q.question} (${q.answers.map(x => x.text).join(', ')})`; }
    case 'addItem': case 'addObject': { const id = w[0] === 'addItem' ? w[1] : w[3]; return itemInfo(id)?.name ?? id; }
  }
  return w.slice(1, c ? c.args.length + 1 : undefined).join(' ');
}
type Kinds = SceneArg | 'time' | 'season' | 'weather' | 'day';
export function SceneInput({ type, label: l, value, onChange, cast }: { type: Kinds; label: string; value: string; onChange: (v: string) => void; cast: string[] }) {
  const pick = (list: [string, string][]) => <Choose label={l} value={value} onChange={onChange} list={list} />;
  switch (type) {
    case 'actor': return pick(cast.map(c => [c, c === 'farmer' ? 'Farmer' : c])); case 'dir': return pick(DIRS); case 'emote': return pick(EMOTES); case 'person': return pick(people()); case 'place': return pick(places()); case 'letter': return pick(letters()); case 'time': return pick(TIMES); case 'season': return pick(SEASONS); case 'weather': return pick(WEATHER); case 'day': return pick(DAYS);
    case 'flag': return <input type="checkbox" checked={value === 'true'} onChange={e => onChange(String(e.target.checked))} />; case 'text': return <textarea aria-label={l} value={text(value)} onChange={e => onChange(e.target.value.replace(/\n/g, ' '))} />;
    case 'item': return <ItemPick label={l} value={value && !/^\(/.test(value) ? `(O)${value}` : value} onChange={onChange} />; case 'sound': return <input list="sounds" aria-label={l} value={value} onChange={e => onChange(e.target.value.trim())} />; case 'music': return <input list="music" aria-label={l} value={value} onChange={e => onChange(e.target.value.trim())} />;
    case 'number': return <NumberText label={l} value={value} onChange={onChange} />; default: return <input aria-label={l} value={value} onChange={e => onChange(e.target.value)} />;
  }
}
function NumberText({ label: l, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) { const [draft, setDraft] = useState<string | null>(null); return <input className="tiny" type="number" step="any" aria-label={l} value={draft ?? value} onChange={e => { setDraft(e.target.value); if (e.target.value !== '') onChange(e.target.value); }} onBlur={() => setDraft(null)} />; }

// --- where, when and who ---
function Setup({ scene, place, set }: { scene: Scene; place: string; set: (v: Partial<Scene>) => void }) {
  const [id, setId] = useState<string | null>(null), names = scene.actors.map(a => a.name), rule = (i: number, raw: string | null) => set({ when: scene.when.flatMap((w, n) => n === i ? raw ?? [] : w) });
  return <div className="scroll"><h4>Who is in it</h4>{scene.actors.map((a, i) => <div key={a.name} className="pair"><b>{a.name === 'farmer' ? 'Farmer' : a.name}</b><Choose label={`${a.name} faces`} value={String(a.dir)} onChange={v => set({ actors: scene.actors.map((x, n) => n === i ? { ...x, dir: +v } : x) })} list={DIRS} />{a.name !== 'farmer' && <button className="x" title="Remove" onClick={() => set({ actors: scene.actors.filter((_, n) => n !== i) })}>×</button>}</div>)}
    <Choose label="Add someone" value="" onChange={v => { const f = scene.actors[0]; if (v) set({ actors: [...scene.actors, { name: v, x: (f?.x ?? 10) + scene.actors.length, y: f?.y ?? 10, dir: 2 }] }); }} list={people().filter(([k]) => !names.includes(k))} />
    <h4>Opening music</h4><input list="music" aria-label="Opening music" value={scene.music} onChange={e => set({ music: e.target.value.replace(/\//g, '') })} />
    <h4>When it plays</h4><label className="check"><input type="radio" checked={scene.walkIn} onChange={() => set({ walkIn: true })} />Once, when the player walks into {mapTitle(mapOf(place) ?? place)}</label><label className="check"><input type="radio" checked={!scene.walkIn} onChange={() => { if (/^\d+$/.test(scene.id)) toast('Scenes with a number for an ID always play when the player walks in. Give it a name first.'); else set({ walkIn: false }); }} />Only when a blueprint starts it</label>
    {scene.walkIn && <><h4>Only if all of these are true</h4>{scene.when.map((raw, i) => { const { rule: r, args } = ruleOf(raw); return <div key={i} className="bp check-card"><header><b>{r?.name ?? 'The game’s own condition'}</b><button className="x" title="Remove" onClick={() => rule(i, null)}>×</button></header>{r ? <div className="args">{r.args.map((a, n) => <label key={n} className="field">{a.label}<SceneInput type={a.type} label={a.label} cast={[]} value={args[n] ?? a.start} onChange={v => { const next = r.args.map((x, k) => args[k] ?? x.start); next[n] = v; rule(i, ruleRaw(r, next)); }} /></label>)}</div> : <input aria-label="Condition" value={raw} onChange={e => rule(i, e.target.value.replace(/\//g, ''))} />}</div>; })}
      <select aria-label="Add a condition" value="" onChange={e => { const r = RULES.find(x => x.cmd === e.target.value); if (r) set({ when: [...scene.when, ruleRaw(r, r.args.map(a => a.start))] }); }}><option value="">Add a condition…</option>{RULES.map(r => <option key={r.cmd} value={r.cmd}>{r.name}</option>)}</select></>}
    <h4>ID</h4><div className="split"><input aria-label="ID" value={id ?? pretty(scene.id)} onChange={e => setId(e.target.value.replace(/[^A-Za-z0-9_.-]/g, ''))} />{id !== null && id !== pretty(scene.id) && <button onClick={() => { if (id) set({ id: `${MOD}_${id}` }); setId(null); }}>Rename</button>}</div></div>;
}
function NewScene({ close }: { close: () => void }) {
  useStore(); const [name, setName] = useState(''), [place, setPlace] = useState('Town'), [who, setWho] = useState('Abigail'), m = mapOf(place), doc = m ? getMap(m) : null, id = `${MOD}_${slug(name)}`, start = doc && clearSpot(doc);
  useEffect(() => { void loadData(table(place)); }, [place]); const taken = keys(table(place)).some(k => k.split('/')[0] === id);
  const create = () => { const p = start!, s: Scene = { id, when: [], walkIn: true, music: 'playful', camera: { x: p.x, y: p.y }, actors: [{ name: 'farmer', x: p.x - 1, y: p.y, dir: 1 }, { name: who, x: p.x + 1, y: p.y, dir: 3 }], lines: ['skippable', 'pause 800', command(['speak', who, 'Oh! Hi, @.$h']), 'emote farmer 32', 'pause 500', 'end'].map(line) }; setEntry(table(place), sceneKey(s), sceneScript(s), 'scenes'); S.scene = { place, key: sceneKey(s) }; notify(); close(); };
  return <Dialog title="New cutscene" close={close}><label className="field">Name<input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Stargazing" /></label><div className="two"><label className="field">Where<Choose label="Where" value={place} onChange={setPlace} list={places()} /></label><label className="field">With<Choose label="With" value={who} onChange={setWho} list={people()} /></label></div>{taken && slug(name) && <p className="bad">You already have something with that name.</p>}<footer><button onClick={close}>Cancel</button><button className="primary" disabled={!slug(name) || taken || !start} onClick={create}>Create</button></footer></Dialog>;
}
/** The clear tile nearest the middle of a map with room for two people. */
function clearSpot(d: MapDoc) {
  const ok = (x: number, y: number) => x >= 0 && y >= 0 && x < d.w && y < d.h && !blocked(d, x, y), cx = Math.floor(d.w / 2), cy = Math.floor(d.h / 2); let best = { x: cx, y: cy }, near = Infinity;
  for (let y = 1; y < d.h; y++) for (let x = 1; x < d.w - 1; x++) { const k = Math.hypot(x - cx, y - cy); if (k < near && ok(x, y) && ok(x - 1, y) && ok(x + 1, y)) { near = k; best = { x, y }; } } return best;
}
