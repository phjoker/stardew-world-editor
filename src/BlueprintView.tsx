import { useEffect, useState, type ReactNode } from 'react';
import type { Args, Blueprint, Step } from '../shared/model.ts';
import { ACTIONS, BUFFS, SKILLS, CHECKS, SOUNDS, TRIGGERS, findCard, newStep, problems, toCSharp, type Arg, type Card } from '../shared/blueprints.ts';
import { S, ask, call, flush, loadData, newId, notify, setList, useStore } from './store.ts';
import { MUSIC } from '../shared/scenes.ts';
import { Choose, DAYS, ItemPick, SEASONS, TIMES, WEATHER, enemies, letters, people, pickTile, places, quests, recipes, scenes, shops } from './pickers.tsx';

type Slot = { parent: string; branch: 'only' | 'steps' | 'yes' | 'no' };
let held: { card?: Card; step?: Step; only: boolean } | null = null;
const make = (kind: string, list: Card[], args: Args = {}, more: Partial<Step> = {}): Step => { const s = newStep(findCard(kind, list)!, newId()); return { ...s, args: { ...s.args, ...args }, ...more }; };

/** Finished examples to start from. */
const EXAMPLES: [string, string, () => Omit<Blueprint, 'id' | 'on'>][] = [
  ['Empty', 'Start from nothing.', () => ({ name: 'New blueprint', when: make('day', TRIGGERS), only: [], steps: [] })],
  ['Healing spring', 'Click a tile to drink and feel better, once a day.', () => ({ name: 'Healing spring', when: make('click', TRIGGERS, { place: 'Forest', x: 60, y: 30 }), only: [make('daily', CHECKS)], steps: [make('ask', ACTIONS, { text: 'The water glows faintly. Drink it?', yes: 'Drink', no: 'Leave it' }, { yes: [make('sound', ACTIONS, { sound: 'healSound' }), make('heal', ACTIONS, { health: 100, energy: 100 }), make('message', ACTIONS, { text: 'Warmth spreads through you.' })], no: [] })] })],
  ['Night ambush', 'Enemies turn up after dark when you enter a place.', () => ({ name: 'Night ambush', when: make('enter', TRIGGERS, { place: 'Forest' }), only: [make('between', CHECKS, { from: 2000, to: 2600 }), make('daily', CHECKS)], steps: [make('sound', ACTIONS, { sound: 'shadowpeep' }), make('notice', ACTIONS, { text: "You're not alone here…" }), make('spawn', ACTIONS, { monster: 'Shadow Brute', count: 3, place: 'Forest', x: 60, y: 30 })] })],
  ['Teleport item', 'Use an item to go somewhere.', () => ({ name: 'Teleport item', when: make('use', TRIGGERS, { item: '(O)72' }), only: [], steps: [make('sound', ACTIONS, { sound: 'wand' }), make('wait', ACTIONS, { seconds: 0.5 }), make('warp', ACTIONS, { place: 'Mountain', x: 31, y: 20 })] })],
  ['Boss reward', 'Beating an enemy gives a reward the first time.', () => ({ name: 'Boss reward', when: make('kill', TRIGGERS), only: [make('once', CHECKS)], steps: [make('sound', ACTIONS, { sound: 'reward' }), make('give', ACTIONS, { item: '(O)74' }), make('friend', ACTIONS, { person: 'Marlon', points: 250 })] })],
];

const mapSteps = (list: Step[], f: (s: Step) => Step | null): Step[] => list.flatMap(s => { const n = f(s); return n ? [{ ...n, ...(n.yes ? { yes: mapSteps(n.yes, f) } : {}), ...(n.no ? { no: mapSteps(n.no, f) } : {}) }] : []; });
const contains = (s: Step, id: string): boolean => s.id === id || [...(s.yes ?? []), ...(s.no ?? [])].some(x => contains(x, id));

export function BlueprintView() {
  useStore(); const list = S.project!.blueprints ?? [], b = list.find(x => x.id === S.blueprint) ?? null, [picking, setPicking] = useState(false), [code, setCode] = useState(false), [built, setBuilt] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false), [target, setTarget] = useState<Slot>({ parent: '', branch: 'steps' });
  useEffect(() => { for (const a of ['Data/mail', 'Data/Shops', 'Data/CookingRecipes', 'Data/CraftingRecipes']) void loadData(a); }, []); useEffect(() => { setBuilt(null); setTarget({ parent: '', branch: 'steps' }); }, [S.blueprint]);
  const save = (l: Blueprint[]) => setList('blueprints', l, 'blueprints'), set = (v: Partial<Blueprint>) => { if (b) { setBuilt(null); save(list.map(x => x.id === b.id ? { ...x, ...v } : x)); } };
  const open = (id: string | null) => { S.blueprint = id; notify(); };
  /** Puts a card into a list. Moving an existing card takes it out of its old spot first. */
  function drop(slot: Slot, index: number, h: { card?: Card; step?: Step }) {
    if (!b) return; const s = h.step ?? newStep(h.card!, newId()); if (h.step && contains(h.step, slot.parent)) return;
    let only = b.only, steps = b.steps;
    if (h.step) {
      const at = (slot.branch === 'only' ? only : slot.branch === 'steps' ? steps : find(steps, slot.parent)?.[slot.branch] ?? []).findIndex(x => x.id === s.id); if (at >= 0 && at < index) index--;
      only = only.filter(x => x.id !== s.id); steps = mapSteps(steps, x => x.id === s.id ? null : x);
    }
    const put = (l: Step[]) => [...l.slice(0, index), s, ...l.slice(index)];
    if (slot.branch === 'only') only = put(only); else if (slot.branch === 'steps') steps = put(steps); else steps = mapSteps(steps, x => x.id === slot.parent ? { ...x, [slot.branch]: put(x[slot.branch as 'yes' | 'no'] ?? []) } : x);
    set({ only, steps });
  }
  const change = (id: string, v: Step | null) => { if (b) set({ when: b.when.id === id && v ? v : b.when, only: b.only.flatMap(s => s.id === id ? v ?? [] : s), steps: mapSteps(b.steps, s => s.id === id ? v : s) }); };
  const add = (c: Card, only: boolean) => { if (!b) return; const slot: Slot = only ? { parent: '', branch: 'only' } : target.branch !== 'steps' && find(b.steps, target.parent) ? target : { parent: '', branch: 'steps' }; drop(slot, only ? b.only.length : slot.branch === 'steps' ? b.steps.length : find(b.steps, slot.parent)![slot.branch as 'yes' | 'no']!.length, { card: c }); };
  const test = async () => { setBusy(true); try { await flush(); await call(`/api/projects/${S.project!.id}/build`, { method: 'POST' }); setBuilt({ ok: true, text: 'It builds. Press Play to try it in the game.' }); } catch (e) { setBuilt({ ok: false, text: (e as Error).message }); } setBusy(false); };
  const warn = b ? problems(b) : [];

  const cards = (l: Step[], slot: Slot, defs: Card[]) => <Drop only={slot.branch === 'only'} className="flow" onDrop={h => drop(slot, l.length, h)}>{l.map((s, i) => <Drop key={s.id} only={slot.branch === 'only'} halves className="slot" onDrop={(h, after) => drop(slot, after ? i + 1 : i, h)}>{card(s, slot, i, l, defs)}</Drop>)}{!l.length && <p className="note drop">{slot.branch === 'only' ? 'Always. Add a check to be choosier.' : 'Drag a card here, or click one on the right.'}</p>}</Drop>;
  function card(s: Step, slot: Slot, i: number, l: Step[], defs: Card[]) {
    const c = findCard(s.kind, defs); if (!c) return <div className="bp bad">Unknown card "{s.kind}"<button className="x" onClick={() => change(s.id, null)}>×</button></div>;
    const inner = s.kind === 'if' ? findCard(String(s.args.check ?? ''), CHECKS) : undefined;
    return <div className={'bp' + (defs === CHECKS ? ' check-card' : '')} draggable onDragStart={e => { if ((e.target as HTMLElement).closest('.bp') !== e.currentTarget) return; e.stopPropagation(); held = { step: s, only: slot.branch === 'only' }; e.dataTransfer.setData('text/plain', 'x'); }} onDragEnd={() => { held = null; }}>
      <header><b>{c.name}</b><span className="tools"><button className="x" title="Move up" disabled={!i} onClick={() => drop(slot, i - 1, { step: s })}>↑</button><button className="x" title="Move down" disabled={i === l.length - 1} onClick={() => drop(slot, i + 2, { step: s })}>↓</button><button className="x" title="Remove" onClick={() => change(s.id, null)}>×</button></span></header>
      {s.kind === 'if' && <select aria-label="Check" value={String(s.args.check ?? '')} onChange={e => { const q = findCard(e.target.value, CHECKS); change(s.id, { ...s, args: { check: e.target.value, ...(q ? newStep(q, '').args : {}) } }); }}><option value="">Choose a check…</option>{CHECKS.map(q => <option key={q.kind} value={q.kind}>{q.name}</option>)}</select>}
      <ArgFields card={inner ?? c} args={s.args} onChange={args => change(s.id, { ...s, args })} />
      {c.branch && (['yes', 'no'] as const).map((k, n) => <div key={k} className={'branch' + (target.parent === s.id && target.branch === k ? ' on' : '')} onClick={e => { e.stopPropagation(); setTarget({ parent: s.id, branch: k }); }}><h4>{s.kind === 'ask' ? `If they answer "${s.args[k]}"` : c.branch![n]}</h4>{cards(s[k] ?? [], { parent: s.id, branch: k }, ACTIONS)}</div>)}
    </div>;
  }
  const shelf = (title: string, l: Card[], only: boolean) => [...new Set(l.map(c => c.group))].map(g => <div key={title + g}><h4>{only ? title : g}</h4>{l.filter(c => c.group === g).map(c => <button key={c.kind} className="row shelf" draggable onDragStart={e => { held = { card: c, only }; e.dataTransfer.setData('text/plain', 'x'); }} onDragEnd={() => { held = null; }} onClick={() => add(c, only)}>{c.name}</button>)}</div>);

  return <div className="world data">
    <nav className="list"><button className="primary" onClick={() => setPicking(true)}>New blueprint</button><div className="scroll">{list.map(x => <button key={x.id} className={'row' + (x.id === b?.id && !picking ? ' on' : '')} onClick={() => { setPicking(false); open(x.id); }}><span>{x.name}</span>{!x.on ? <small>Off</small> : problems(x).length > 0 && <small className="bad">Unfinished</small>}</button>)}</div></nav>
    <main className="sheetpane">{picking || !b ? <div className="form"><h2>{list.length && !picking ? 'Choose a blueprint, or start a new one' : 'What should happen?'}</h2><p className="note">A blueprint adds something new to the game: when this happens, do that. The editor turns it into a real C# mod for you.</p><div className="examples">{EXAMPLES.map(([n, d, f]) => <button key={n} onClick={() => { const id = newId(); save([...list, { id, on: true, ...f() }]); setPicking(false); open(id); }}><b>{n}</b><small>{d}</small></button>)}</div></div>
      : <div className="form blueprint" onClick={() => setTarget({ parent: '', branch: 'steps' })}>
        <header><input className="title" aria-label="Blueprint name" value={b.name} onChange={e => set({ name: e.target.value })} /><label className="check"><input type="checkbox" checked={b.on} onChange={e => set({ on: e.target.checked })} />On</label><button className="danger" onClick={async () => { if (await ask({ title: `Delete ${b.name}?`, ok: 'Delete blueprint', danger: true }) !== null) { save(list.filter(x => x.id !== b.id)); open(null); } }}>Delete</button></header>
        <h3>When</h3><div className="bp when"><select aria-label="When" value={b.when.kind} onChange={e => set({ when: newStep(findCard(e.target.value, TRIGGERS)!, b.when.id) })}>{[...new Set(TRIGGERS.map(t => t.group))].map(g => <optgroup key={g} label={g}>{TRIGGERS.filter(t => t.group === g).map(t => <option key={t.kind} value={t.kind}>{t.name}</option>)}</optgroup>)}</select>{findCard(b.when.kind, TRIGGERS) && <ArgFields card={findCard(b.when.kind, TRIGGERS)!} args={b.when.args} onChange={args => set({ when: { ...b.when, args } })} />}</div>
        <h3>Only if</h3>{cards(b.only, { parent: '', branch: 'only' }, CHECKS)}
        <h3>Then</h3>{cards(b.steps, { parent: '', branch: 'steps' }, ACTIONS)}
        {warn.length > 0 && <ul className="bad">{warn.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        <div className="split"><button onClick={() => setCode(!code)}>{code ? 'Hide the C#' : 'See the C#'}</button><button disabled={busy} onClick={() => void test()}>{busy ? 'Building…' : 'Check that it builds'}</button></div>
        {built && <p className={built.ok ? 'good' : 'bad'} role="status">{built.text}</p>}
        {code && <pre className="source">{toCSharp({ ...S.project!, blueprints: [{ ...b, on: true }] })}</pre>}
      </div>}</main>
    {b && !picking && <aside className="side"><section className="palette"><div className="scroll">{shelf('Then', ACTIONS, false)}{shelf('Only if', CHECKS, true)}</div></section></aside>}
    <datalist id="sounds">{SOUNDS.map(s => <option key={s} value={s} />)}</datalist><datalist id="music">{MUSIC.map(s => <option key={s} value={s} />)}</datalist><datalist id="keys">{[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'F1', 'F2', 'F3', 'F5', 'F6', 'F7', 'F8', 'Space', 'LeftShift', 'LeftControl', 'ControllerY', 'LeftStick'].map(k => <option key={k} value={k} />)}</datalist>
  </div>;
}
/** Takes dropped cards. With `halves`, the half of the card under the pointer decides whether to drop before or after it. */
function Drop({ only, halves, className, onDrop, children }: { only: boolean; halves?: boolean; className: string; onDrop: (h: { card?: Card; step?: Step }, after: boolean) => void; children: ReactNode }) {
  const [side, setSide] = useState<'' | 'before' | 'after'>(''), fits = () => !!held && held.only === only, at = (e: React.DragEvent) => { const r = e.currentTarget.getBoundingClientRect(); return !halves || e.clientY > r.top + r.height / 2 ? 'after' : 'before'; };
  return <div className={`${className} ${side && `over-${side}`}`} onDragOver={e => { if (!fits()) return; e.preventDefault(); e.stopPropagation(); setSide(at(e)); }} onDragLeave={() => setSide('')} onDrop={e => { if (!fits()) return; e.preventDefault(); e.stopPropagation(); setSide(''); const h = held!; held = null; onDrop(h, at(e) === 'after'); }}>{children}</div>;
}
const find = (l: Step[], id: string): Step | undefined => { for (const s of l) { if (s.id === id) return s; const x = find([...(s.yes ?? []), ...(s.no ?? [])], id); if (x) return x; } };

function ArgFields({ card, args, onChange }: { card: Card; args: Args; onChange: (a: Args) => void }) {
  const spot = card.args.some(a => a.name === 'x') && card.args.some(a => a.name === 'place'), put = (n: string, v: Args[string]) => onChange({ ...args, [n]: v });
  if (!card.args.length) return null;
  return <div className="args">{card.args.map(a => <label key={a.name} className={a.type === 'check' ? 'check' : 'field' + (/^(long|code)$/.test(a.type) ? ' wide' : '')}>{a.type !== 'check' && a.label}<ArgInput arg={a} value={args[a.name] ?? a.start} onChange={v => put(a.name, v)} />{a.type === 'check' && a.label}</label>)}
    {spot && <button className="ghost" onClick={() => pickTile('Click the tile you mean.', String(args.place), (place, x, y) => onChange({ ...args, place, x, y }), !/^(warp|step|spawn|drop)$/.test(card.kind))}>Pick on the map</button>}</div>;
}
function ArgInput({ arg: a, value, onChange }: { arg: Arg; value: Args[string]; onChange: (v: Args[string]) => void }) {
  const v = String(value ?? ''), list = (l: [string, string][]) => <Choose label={a.label} value={v} onChange={onChange} list={l} />;
  switch (a.type) {
    case 'check': return <input type="checkbox" checked={!!value} onChange={e => onChange(e.target.checked)} />;
    case 'number': case 'tile': return <input className="tiny" type="number" step={a.type === 'tile' ? 1 : 'any'} value={v} onChange={e => onChange(e.target.value === '' ? '' : +e.target.value)} />;
    case 'long': return <textarea value={v} onChange={e => onChange(e.target.value)} />;
    case 'code': return <textarea className="code" spellCheck={false} value={v} onChange={e => onChange(e.target.value)} />;
    case 'item': return <ItemPick label={a.label} value={v} onChange={onChange} />;
    case 'person': return list(people()); case 'place': return list(places()); case 'monster': return list(enemies()); case 'season': return list(SEASONS); case 'weather': return list(WEATHER); case 'day': return list(DAYS);
    case 'time': return <Choose label={a.label} value={v} onChange={x => onChange(+x)} list={TIMES} />;
    case 'buff': return list(BUFFS.map(b => [b, b])); case 'scene': return list(scenes()); case 'letter': return list(letters()); case 'quest': return list(quests()); case 'shop': return list(shops()); case 'recipe': return list(recipes()); case 'skill': return list(SKILLS.map(s => [s, s]));
    case 'music': return <input list="music" value={v} onChange={e => onChange(e.target.value)} />;
    case 'sound': return <input list="sounds" value={v} onChange={e => onChange(e.target.value)} />; case 'key': return <input list="keys" value={v} onChange={e => onChange(e.target.value)} />;
    default: return <input value={v} onChange={e => onChange(e.target.value)} />;
  }
}
