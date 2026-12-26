// The start screen and every window that opens from the top bar.
import { useEffect, useMemo, useRef, useState } from 'react';
import { goodVersion } from '../shared/exporter.ts';
import type { Json, Project } from '../shared/model.ts';
import { MOD, slug } from '../shared/model.ts';
import { LANGUAGES, projectTexts } from '../shared/translate.ts';
import { S, ask, call, closeProject, flush, loadData, locationOf, mapOf, notify, openProject, original, post, readStatus, reopen, setList, toast, touch, useStore, watchRun, type Run } from './store.ts';
import { Choose, ItemPick, SEASONS, TIMES, pickTile, places } from './pickers.tsx';
import { Dialog, Search } from './ui.tsx';

type Close = { close: () => void };
const when = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const failed = (e: unknown) => toast((e as Error).message);

export function Start() {
  useStore(); const [list, setList] = useState<{ id: string; name: string; author: string; saved: number; broken?: string }[] | null>(null), [name, setName] = useState(''), [author, setAuthor] = useState(localStorage.getItem('author') ?? ''), [error, setError] = useState(''), [game, setGame] = useState(false), [fix, setFix] = useState(''), file = useRef<HTMLInputElement>(null);
  const read = () => call<NonNullable<typeof list>>('/api/projects').then(setList, e => setError((e as Error).message)); useEffect(() => { void read(); }, []);
  const open = (id: string) => openProject(id).catch(e => setError((e as Error).message));
  const create = async () => { try { localStorage.setItem('author', author); await open((await post<Project>('/api/projects', { name, author })).id); } catch (e) { setError((e as Error).message); } };
  const bring = async (f: File | undefined) => { if (!f) return; try { const r = await call<Project>('/api/projects/import', { method: 'POST', body: f }); await open(r.id); } catch (e) { setError((e as Error).message); } };
  return <div className="start"><header><h1>Stardew World Editor</h1><button className="ghost" onClick={() => setGame(true)}>{S.status?.game ? `Stardew Valley ${S.status.game.version}` : 'Game and mods'}</button></header>
    {S.status?.notes.map(n => <p key={n} className="note bad">{n}</p>)}
    <form onSubmit={e => { e.preventDefault(); void create(); }}><h2>New mod</h2><label className="field">Mod name<input autoFocus value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder="Hidden Grove" /></label><label className="field">Made by<input value={author} maxLength={80} onChange={e => setAuthor(e.target.value)} /></label>{error && <p className="bad" role="alert">{error}</p>}<button className="primary" disabled={!slug(name) || !slug(author)}>Create mod</button></form>
    <section><h2>Your mods</h2>{list?.length === 0 && <p className="note">Mods you make show up here.</p>}{list?.map(p => <div className="modrow" key={p.id}><button className="row" disabled={!!p.broken} onClick={() => void open(p.id)}><span>{p.name}</span><small>{when(p.saved)}</small></button>
      <button className="ghost" title={`Make a copy of ${p.name}`} disabled={!!p.broken} onClick={() => void post(`/api/projects/${p.id}/duplicate`).then(read).catch(e => setError(e.message))}>Copy</button><button className="danger" title={`Delete ${p.name}`} onClick={async () => { if (await ask({ title: `Delete ${p.name}?`, body: 'It moves to the projects/.deleted folder, so you can still get it back by hand.', ok: 'Delete mod', danger: true }) !== null) await call(`/api/projects/${p.id}`, { method: 'DELETE' }).then(read).catch(e => setError(e.message)); }}>Delete</button>
      {p.broken && <p className="note bad">{p.broken} <button className="ghost" onClick={() => setFix(p.id)}>Backups</button></p>}</div>)}
      <button className="ghost" onClick={() => file.current!.click()}>Open a saved copy (.zip)</button><input ref={file} type="file" accept=".zip,application/zip" hidden onChange={e => { void bring(e.target.files?.[0]); e.target.value = ''; }} /></section>
    {game && <Game close={() => setGame(false)} />}{fix && <Backups id={fix} close={() => { setFix(''); void read(); }} />}</div>;
}

export function Details({ close, go }: Close & { go: (d: 'backups' | 'translate' | 'game') => void }) {
  const p = S.project!; useStore(); const set = (k: 'name' | 'author' | 'version' | 'description' | 'nexus', v: string) => { p[k] = v; touch(); };
  const rename = async () => {
    const id = (await ask({ title: 'Change the unique ID', body: "The game tells mods apart by this. Saves remember the mod's items, people and places under it, so change it only before you share the mod.", value: p.uniqueId, ok: 'Change ID' }))?.trim(); if (!id || id === p.uniqueId) return;
    if (!/^[A-Za-z0-9_.-]{3,100}$/.test(id)) return toast('Use at least three letters, numbers, dots, dashes or underscores.');
    p.formerIds = [...new Set([...p.formerIds ?? [], p.uniqueId])].filter(x => x !== id); p.uniqueId = id; touch();
  };
  return <Dialog title="Mod details" close={close}><label className="field">Name<input value={p.name} maxLength={80} onChange={e => set('name', e.target.value)} /></label><div className="two"><label className="field">Made by<input value={p.author} maxLength={80} onChange={e => set('author', e.target.value)} /></label><label className="field">Version<input value={p.version} maxLength={40} onChange={e => set('version', e.target.value.trim())} /></label></div>{!goodVersion(p.version) && <p className="bad">Write the version as numbers with dots, such as 1.0.0. SMAPI refuses anything else.</p>}<label className="field">Description<textarea value={p.description} onChange={e => set('description', e.target.value)} /></label><label className="field">Nexus Mods page number (optional)<input value={p.nexus ?? ''} onChange={e => set('nexus', e.target.value.replace(/\D/g, ''))} placeholder="12345" /><small>With this, players are told when you release an update.</small></label><p className="note">Unique ID: {p.uniqueId} <button className="ghost" onClick={() => void rename()}>Change</button></p>
    <div className="split"><button onClick={() => go('translate')}>Translations</button><button onClick={() => go('backups')}>Backups</button><button onClick={() => go('game')}>Game and mods</button><a className="button plain" href={`/api/projects/${p.id}/copy`} onClick={e => { e.preventDefault(); void flush().then(() => { location.href = `/api/projects/${p.id}/copy`; }).catch(failed); }}>Save a copy</a></div>
    <footer><button onClick={() => void closeProject().catch(failed)}>Open another mod</button><button className="primary" onClick={close}>Done</button></footer></Dialog>;
}

export function Backups({ close, id }: Close & { id: string }) {
  const [list, setList] = useState<{ id: string; time: number }[] | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), mine = S.project?.id === id, at = `/api/projects/${id}/backups`;
  useEffect(() => { void call<{ id: string; time: number }[]>(at).then(setList, e => setError(e.message)); }, []);
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError((e as Error).message); } setBusy(false); };
  return <Dialog title="Backups" close={close}><p>The editor keeps the last 20 versions, one for each stretch of work. Putting one back keeps today's version here too.</p>{error && <p className="bad" role="alert">{error}</p>}
    <div className="scroll short">{list?.map(b => <div className="modrow" key={b.id}><span>{when(b.time)}</span><button disabled={busy} onClick={() => void run(async () => { if (mine && !S.conflict) await flush(); await post(`/api/projects/${id}/restore`, { backup: b.id }); if (mine) await reopen(); close(); toast(`The version from ${when(b.time)} is back.`); })}>Put back</button></div>)}{list?.length === 0 && <p className="note">Nothing here yet.</p>}</div>
    <footer>{mine && <button disabled={busy} onClick={() => void run(async () => { await flush(); setList(await post(at)); })}>Back up now</button>}<button className="primary" onClick={close}>Done</button></footer></Dialog>;
}

/** What the editor found on this computer, and whether to build on the user's other mods. */
export function Game({ close }: Close) {
  useStore(); const s = S.status, p = S.project, snap = s?.snapshot, folders = s?.folders.filter(f => f.mods.length) ?? [], [folder, setFolder] = useState(''), from = folder || snap?.from || folders[0]?.path || '', [busy, setBusy] = useState(false), [error, setError] = useState(''), reading = S.run?.mode === 'snapshot' && S.run.state === 'starting';
  useEffect(() => { void readStatus().catch(e => setError(e.message)); }, []);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError((e as Error).message); } setBusy(false); };
  const read = () => run(async () => { await post('/api/game/read', { folder: from }); await readStatus(); });
  const use = (withMods: boolean) => run(async () => { await flush(); const r = await post<{ notes: string[] }>(`/api/projects/${p!.id}/library`, { withMods }); await reopen(); S.notes = [...new Set([...S.notes, ...r.notes])]; notify(); });
  const row = (n: string, v: string, ok: boolean) => <tr><th>{n}</th><td className={ok ? '' : 'bad'}>{v}</td></tr>;
  return <Dialog title="Game and mods" close={close}>
    {!s ? <p>{error || 'Looking…'}</p> : <><table className="facts"><tbody>{row('Stardew Valley', s.game ? `${s.game.version} (build ${s.game.build})` : 'Not found', !!s.game)}{row('SMAPI', s.smapi || 'Not installed', !!s.smapi)}{row('Content Patcher', s.contentPatcher || 'Not installed', !!s.contentPatcher)}{row('.NET SDK', s.dotnet ? 'Installed' : 'Not installed', s.dotnet)}</tbody></table>
      {s.notes.map(n => <p key={n} className="note bad">{n}</p>)}
      <p className="note">Mods you make here need Stardew Valley 1.6.14 or newer, SMAPI 4.4 and Content Patcher 2.9.</p>
      <h4>Build on top of your other mods</h4><p>The editor can read the game with your mods in it, so their items, people and places show up here and you can change them too. It starts the game once with copies of your mods and a throwaway farm. Your saves aren't touched.</p>
      {!folders.length ? <p className="note">There are no mods in the game's folder.</p> : reading ? <><p role="status">Reading your mods… {S.run!.progress}</p><progress max={100} {...(S.run!.progress ? { value: parseInt(S.run!.progress) } : {})} /><button onClick={() => void run(() => post('/api/game/stop'))}>Stop</button></>
        : <>{folders.length > 1 && <label className="field">Mods folder<select value={from} onChange={e => setFolder(e.target.value)}>{folders.map(f => <option key={f.path} value={f.path}>{f.name} ({f.mods.length} mods)</option>)}</select></label>}
          {snap && <p className="note">Last read {when(snap.made)}, with {snap.mods.length} mods.{snap.stale && ' Your game or mods have changed since then.'}</p>}{!!snap?.skipped.length && <Skipped list={snap.skipped} />}
          <button disabled={busy || !s.canPlay} onClick={() => void read()}>{snap ? 'Read them again' : `Read my mods (${folders.find(f => f.path === from)?.mods.length ?? 0})`}</button></>}
      {S.run?.mode === 'snapshot' && S.run.state === 'failed' && <><p className="bad" role="alert">{S.run.error}</p><Problems run={S.run} /></>}
      {p && <label className="check"><input type="checkbox" disabled={busy || reading || (!snap && !p.withMods)} checked={!!p.withMods} onChange={e => void use(e.target.checked)} />Build {p.name} on top of my other mods</label>}
      {p?.withMods && <p className="note">If you use something from another mod, that mod is listed as required, and players are asked to install it.</p>}</>}
    {error && s && <p className="bad" role="alert">{error}</p>}<footer><button className="primary" onClick={close}>Done</button></footer></Dialog>;
}
/** Mods the game refused, with its reasons. */
function Skipped({ list }: { list: { name: string; why: string }[] }) { return <details><summary>{list.length === 1 ? 'One mod was' : `${list.length} mods were`} left out by the game</summary><p className="note">Mods made for Stardew Valley 1.5 often need an update for 1.6.</p><div className="scroll short">{list.map((m, i) => <p key={i} className="note"><b>{m.name}</b>: {m.why}</p>)}</div></details>; }
const Problems = ({ run }: { run: Run }) => <>{run.problems.length > 0 && <details open><summary>Problems the game reported<span>{run.problems.length}</span></summary><pre>{run.problems.join('\n')}</pre></details>}<details><summary>Full log</summary><pre>{run.log.join('\n')}</pre></details></>;

export interface PlayStart { place: string; x: number; y: number; scene?: string }
// kept between openings of the window
const last = { start: null as PlayStart | null, season: '', day: 1, time: 900, items: [] as string[], folder: '' };
export function Play({ close, start }: Close & { start?: PlayStart }) {
  useStore(); const [, tick] = useState(0), set = (v: Partial<typeof last>) => { Object.assign(last, v); tick(n => n + 1); }, [busy, setBusy] = useState(false), [error, setError] = useState(''), run = S.run?.mode === 'play' && S.run.project === S.project!.id ? S.run : null, on = !!run && /starting|ready/.test(run.state), other = !!S.run && !run && /starting|ready/.test(S.run.state), s = S.status, folders = s?.folders.filter(f => f.mods.length) ?? [];
  useEffect(() => { void readStatus().catch(e => setError(e.message)); if (start) set({ start }); }, []);
  if (!last.season) last.season = S.season; const at = start ?? last.start ?? { place: 'Farm', x: 64, y: 16 };
  const act = async (f: () => Promise<unknown>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError((e as Error).message); } setBusy(false); };
  const begin = () => act(async () => { await flush(); await post(`/api/projects/${S.project!.id}/play`, { ...at, season: last.season, day: last.day, time: last.time, items: last.items, folder: last.folder || undefined }); S.run = await call<Run>('/api/run'); watchRun(); notify(); });
  const update = () => act(async () => { await flush(); const r = await post<{ restart: boolean }>(`/api/projects/${S.project!.id}/refresh`); toast(r.restart ? 'Updated. Blueprints and enemies only change after you stop and play again.' : 'The game has your latest changes. Leave the area and come back to see map changes.'); });
  return <Dialog title="Play your mod" close={close}>{on ? <><p role="status">{run.state === 'starting' ? 'Starting the game. This takes about half a minute…' : 'The game is running with your mod.'}</p><Problems run={run} /><footer><button disabled={busy} onClick={() => void act(() => post('/api/game/stop'))}>Stop the game</button><button className="primary" disabled={busy || run.state !== 'ready'} onClick={() => void update()}>Send my changes</button></footer></>
    : <><p>Starts the game on a throwaway farm with this mod in it. Your own saves and mods aren't touched.</p>{s && !s.canPlay && s.notes.map(n => <p key={n} className="note bad">{n}</p>)}
      {at.scene ? <p><b>Plays the cutscene right away.</b></p> : <div className="split"><Choose label="Start in" value={at.place} onChange={place => { const x = { place, x: 10, y: 10 }; set({ start: x }); }} list={start ? places().filter(([k]) => k === at.place) : places()} /><button onClick={() => { close(); pickTile('Click the tile to start on.', at.place, (place, x, y) => { last.start = { place, x, y }; window.dispatchEvent(new CustomEvent('open-play')); }); }}>Tile {at.x}, {at.y}</button></div>}
      <div className="three"><label className="field">Season<Choose label="Season" value={last.season} onChange={season => set({ season })} list={SEASONS} /></label><label className="field">Day<input type="number" min={1} max={28} value={last.day} onChange={e => set({ day: Math.max(1, Math.min(28, Math.round(+e.target.value) || 1)) })} /></label><label className="field">Time<Choose label="Time" value={String(last.time)} onChange={t => set({ time: +t })} list={TIMES.filter(([t]) => +t <= 2500)} /></label></div>
      <label className="field">Start with</label><div className="chips">{last.items.map((id, i) => <span key={i} className="chip"><ItemPick label="Item" value={id} onChange={v => set({ items: last.items.map((x, n) => n === i ? v : x) })} /><button className="x" title="Remove" onClick={() => set({ items: last.items.filter((_, n) => n !== i) })}>×</button></span>)}<button className="ghost" onClick={() => set({ items: [...last.items, '(O)24'] })}>Add an item</button></div>
      <label className="field">With other mods<select value={last.folder} onChange={e => set({ folder: e.target.value })}><option value="">Only this mod</option>{folders.map(f => <option key={f.path} value={f.path}>Everything in "{f.name}" ({f.mods.length})</option>)}</select></label>
      {run && run.state === 'failed' && <p className="bad" role="alert">{run.error}</p>}{run && run.log.length > 0 && <Problems run={run} />}{!!run?.skipped.length && <Skipped list={run.skipped} />}{other && <p className="note">The game is busy with something else right now.</p>}{error && <p className="bad" role="alert">{error}</p>}
      <footer><button onClick={close}>Cancel</button><button className="primary" disabled={busy || other || !s?.canPlay} onClick={() => void begin()}>{busy ? 'Building…' : 'Play'}</button></footer></>}</Dialog>;
}
/** Where Play should start, going by what is on screen. */
export function playHere(): PlayStart | undefined {
  if (S.view === 'scenes' && S.scene && S.project!.data[`Data/Events/${S.scene.place}`]?.[S.scene.key] != null) return { place: S.scene.place, x: 10, y: 10, scene: S.scene.key.split('/')[0] };
  if (S.view === 'world' && last.start?.place !== locationOf(S.mapAsset) && mapOf(locationOf(S.mapAsset))) { const a = S.project!.data['Data/Locations']?.[locationOf(S.mapAsset)] as { DefaultArrivalTile?: { X: number; Y: number } } | undefined; last.start = { place: locationOf(S.mapAsset), x: a?.DefaultArrivalTile?.X ?? 10, y: a?.DefaultArrivalTile?.Y ?? 10 }; }
  return undefined;
}

/** Every piece of text in the mod beside its translation. */
export function Translate({ close }: Close) {
  useStore(); const p = S.project!, [lang, setLang] = useState(() => Object.keys(p.translations ?? {})[0] ?? 'de'), [q, setQ] = useState(''), [left, setLeft] = useState(false), [ready, setReady] = useState(false);
  useEffect(() => { void Promise.all(Object.keys(p.data).map(loadData)).then(() => setReady(true)); }, []);
  const texts = useMemo(() => { const seen = new Set<string>(); return ready ? projectTexts(p, original).filter(t => !seen.has(t.text) && !!seen.add(t.text)) : []; }, [ready, p.rev]);
  const mine = p.translations?.[lang] ?? {}, put = (text: string, v: string) => { const next = { ...mine }; if (v) next[text] = v; else delete next[text]; const all = { ...p.translations, [lang]: next }; if (!Object.keys(next).length) delete all[lang]; setList('translations', all, 'data'); };
  const shown = texts.filter(t => (!left || !mine[t.text]) && (t.text + (mine[t.text] ?? '')).toLowerCase().includes(q.toLowerCase())), done = texts.filter(t => mine[t.text]).length, show = (s: string) => s.replaceAll(`${MOD}_`, '');
  return <Dialog title="Translations" wide close={close}><p>Players see your mod in their own language, and in yours where a translation is missing. Keep marks like @, $h and #$b# as they are.</p>
    <div className="split"><select aria-label="Language" value={lang} onChange={e => setLang(e.target.value)}>{LANGUAGES.map(([c, n]) => <option key={c} value={c}>{n}{p.translations?.[c] ? ' ·' : ''}</option>)}</select><Search value={q} onChange={setQ} placeholder="Find text" /><label className="check"><input type="checkbox" checked={left} onChange={e => setLeft(e.target.checked)} />Only what's left</label><span className="note">{done} of {texts.length} done</span></div>
    <div className="scroll tall">{!ready ? <p className="note">Loading…</p> : !texts.length ? <p className="note">There's no text in this mod yet.</p> : shown.slice(0, 200).map(t => <div className="trans" key={t.spot + t.text}><div><small>{t.where.replace(/[._]/g, ' ')}</small><p>{show(t.text)}</p></div><textarea aria-label={`Translation of ${show(t.text).slice(0, 60)}`} value={mine[t.text] ?? ''} onChange={e => put(t.text, e.target.value)} /></div>)}{shown.length > 200 && <p className="note">Showing the first 200. Search to narrow this down.</p>}</div>
    <footer><button className="primary" onClick={close}>Done</button></footer></Dialog>;
}

interface Result { dir: string; mods: string[]; files: string[]; warnings: string[]; content: string; zip: string; needs: string[]; code: Record<string, string> | null; notice: string | null }
const and = (l: string[]) => l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] ?? '';
export function Export({ close }: Close) {
  const [targets, setTargets] = useState<string[]>([]), [to, setTo] = useState(''), [r, setR] = useState<Result | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), p = S.project!;
  useEffect(() => { void call<string[]>(`/api/projects/${p.id}/targets`).then(setTargets, () => {}); }, []);
  const go = async () => { setBusy(true); setError(''); try { await flush(); setR(await post<Result>(`/api/projects/${p.id}/export`, { target: to || undefined })); } catch (e) { setError((e as Error).message); } setBusy(false); };
  return <Dialog title={r ? 'Your mod is ready' : 'Make mod'} close={close}>{r ? <>
      {r.warnings.length > 0 && <><h4>Check these first</h4><ul>{r.warnings.map(w => <li key={w}>{w}</li>)}</ul></>}
      <h4>To share it</h4><p>Everything is in one zip. Players unzip it into their Mods folder. They need Stardew Valley 1.6.14 or newer, {and(r.needs)}.</p><a className="button primary" href={`/api/projects/${p.id}/zip`} download={r.zip}>Save {r.zip}</a>{r.notice && <p className="note">Your mod includes a small part of this editor, so its licence is in the zip as "{r.notice}". Leave that file in when you share the mod. The rest of the mod is yours.</p>}
      <h4>To play it here</h4><p>{and(r.mods)} {r.mods.length > 1 ? 'are' : 'is'} in:</p><code>{r.dir}</code>
      <details><summary>See what was made</summary><pre>{r.files.join('\n')}</pre>{r.mods.some(m => m.startsWith('[CP]')) && <><h4>content.json</h4><pre>{r.content}</pre></>}{r.code && <><h4>Blueprints.cs</h4><pre>{r.code['Blueprints.cs']}</pre></>}</details><footer><button className="primary" onClick={close}>Done</button></footer></>
    : <><p>This builds a mod with only your changes in it, ready to play or share.</p><label className="field">Put it in<select value={to} onChange={e => setTo(e.target.value)}><option value="">This project's export folder</option>{targets.map(t => <option key={t} value={t}>The game's "{t.split(/[\\/]/).pop()}" folder</option>)}</select></label>{to && !/[\\/]Mods$/.test(to) && <p className="note">SMAPI normally loads mods only from a folder named "Mods".</p>}{to && <p className="note">Restart the game to load it. Back up your save before testing new areas.</p>}{error && <p className="bad" role="alert">{error}</p>}<footer><button onClick={close}>Cancel</button><button className="primary" disabled={busy} onClick={() => void go()}>{busy ? 'Making…' : 'Make mod'}</button></footer></>}</Dialog>;
}
