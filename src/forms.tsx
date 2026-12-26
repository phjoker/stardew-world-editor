// Builds editing forms from the game's own description of its data.
import { useState } from 'react';
import type { Json, JsonObject } from '../shared/model.ts';
import { MOD, norm, same } from '../shared/model.ts';
import { S, addTexture, freeTexture, getImage, itemInfo, keys, label, newCanvas, notify, text, textureExists, textureSize, type Field } from './store.ts';
import { IconPic } from './ui.tsx';

export const words = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^(.)(.*)$/, (_, a: string, b: string) => a.toUpperCase() + b.toLowerCase()).replace(/\bnpc\b/i, 'NPC').replace(/ id\b/i, ' ID');
const base = (t: string) => t.replace(/\?$/, '');
export const blank = (type: string): Json => {
  const t = base(type); if (type.endsWith('?')) return null; if (t === 'string') return ''; if (t === 'bool') return false; if (t === 'int' || t === 'float') return 0; if (t.startsWith('list<')) return []; if (t.startsWith('dict<')) return {};
  if (t === 'Rectangle') return { X: 0, Y: 0, Width: 16, Height: 16 }; if (t === 'Point' || t === 'Vector2') return { X: 0, Y: 0 };
  const s = S.schema[t]; if (s?.enum) return s.enum[0]; return Object.fromEntries((s?.fields ?? []).map(f => [f.name, structuredClone(f.default ?? (f.name === 'Id' ? '' : null))]));
};
const inner = (t: string) => base(t).replace(/^(list|dict)</, '').replace(/>$/, '');

export function ItemOptions() { return <datalist id="items">{keys('Data/Objects').map(k => <option key={k} value={k}>{label('Data/Objects', k)}</option>)}</datalist>; }

export function Value({ type, name, value, onChange, doc }: { type: string; name: string; value: Json | undefined; onChange: (v: Json) => void; doc?: string | null }) {
  const t = base(type), nullable = type.endsWith('?'), id = name;
  if (t === 'bool') return nullable ? <select aria-label={id} value={String(value ?? '')} onChange={e => onChange(e.target.value === '' ? null : e.target.value === 'true')}><option value="">Default</option><option value="true">Yes</option><option value="false">No</option></select> : <input type="checkbox" aria-label={id} checked={!!value} onChange={e => onChange(e.target.checked)} />;
  if (t === 'int' || t === 'float') return <NumberBox label={id} whole={t === 'int'} value={value as number | null | undefined} nullable={nullable} onChange={onChange} />;
  if (S.schema[t]?.enum) return <select aria-label={id} value={String(value ?? '')} onChange={e => onChange(e.target.value || null)}>{(nullable || value == null) && <option value="">Default</option>}{S.schema[t].enum!.map(o => <option key={o} value={o}>{words(o)}</option>)}</select>;
  if (t === 'string') {
    const shown = text(value ?? ''), put = (v: string) => onChange(v === '' ? null : v);
    if (/Texture$|^Portrait$|^Sprite$|^TextureName$/.test(name) && name !== 'TextureName') return <TextureBox name={name} value={value as string | null} onChange={onChange} />;
    if (/ItemId$/.test(name)) { const i = value ? itemInfo(value as string) : null; return <span className="item"><IconPic icon={i?.icon ?? null} size={24} /><input aria-label={id} list="items" value={(value as string) ?? ''} onChange={e => put(e.target.value)} /><small>{i?.name ?? (value ? '' : 'None')}</small></span>; }
    return /Description|Text|Dialogue/.test(name) || shown.length > 60 ? <textarea aria-label={id} value={shown} onChange={e => put(e.target.value)} /> : <input aria-label={id} value={shown} onChange={e => put(e.target.value)} />;
  }
  if (t === 'Rectangle' || t === 'Point' || t === 'Vector2') {
    const v = value as JsonObject | null; if (!v) return <button onClick={() => onChange(blank(t))}>Set</button>;
    return <span className="xy">{Object.keys(blank(t) as JsonObject).map(k => <label key={k}>{k === 'Width' ? 'W' : k === 'Height' ? 'H' : k}<NumberBox label={`${id} ${k}`} whole={t !== 'Vector2'} value={v[k] as number} onChange={n => onChange({ ...v, [k]: n })} /></label>)}{nullable && <button className="x" title="Clear" onClick={() => onChange(null)}>×</button>}</span>;
  }
  if (t.startsWith('list<')) return <ListBox type={inner(t)} name={name} value={(value as Json[]) ?? []} onChange={onChange} />;
  if (t.startsWith('dict<')) return <DictBox type={inner(t)} name={name} value={(value as JsonObject) ?? {}} onChange={onChange} />;
  if (S.schema[t]?.fields) return value ? <div className="nest"><Fields type={t} value={value as JsonObject} onChange={onChange} /><button className="ghost" onClick={() => onChange(null)}>Clear</button></div> : <button onClick={() => onChange(blank(t))}>Add</button>;
  return <JsonBox label={id} value={value ?? null} onChange={onChange} title={doc ?? ''} />;
}
function NumberBox({ value, onChange, whole, nullable, label: l }: { value: number | null | undefined; onChange: (v: Json) => void; whole: boolean; nullable?: boolean; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const put = (s: string) => { setDraft(s); if (s === '' && nullable) onChange(null); else if (s !== '' && Number.isFinite(+s) && (!whole || Number.isInteger(+s))) onChange(+s); };
  return <input type="number" aria-label={l} step={whole ? 1 : 'any'} value={draft ?? value ?? ''} onChange={e => put(e.target.value)} onBlur={() => setDraft(null)} placeholder={nullable ? 'Default' : ''} />;
}
export function JsonBox({ value, onChange, label: l, title }: { value: Json; onChange: (v: Json) => void; label: string; title?: string }) {
  const [draft, setDraft] = useState<string | null>(null), [bad, setBad] = useState(false);
  return <><textarea aria-label={l} title={title} className="code" value={draft ?? JSON.stringify(value, null, 1)} onChange={e => { setDraft(e.target.value); try { onChange(JSON.parse(e.target.value)); setBad(false); } catch { setBad(true); } }} onBlur={() => { if (!bad) setDraft(null); }} />{bad && <small className="bad">This isn't valid JSON yet, so it hasn't been saved.</small>}</>;
}
function ListBox({ type, name, value, onChange }: { type: string; name: string; value: Json[]; onChange: (v: Json) => void }) {
  const en = S.schema[type]?.enum;
  if (en && en.length <= 8) return <span className="chips">{en.map(o => <label key={o}><input type="checkbox" checked={value.includes(o)} onChange={e => onChange(e.target.checked ? en.filter(x => x === o || value.includes(x)) : value.filter(x => x !== o))} />{words(o)}</label>)}</span>;
  const set = (i: number, v: Json) => onChange(value.map((x, n) => n === i ? v : x)), remove = (i: number) => onChange(value.filter((_, n) => n !== i));
  const add = () => { const b = blank(type); if (b && typeof b === 'object' && !Array.isArray(b) && 'Id' in b) b.Id = `${MOD}_${Date.now().toString(36)}`; onChange([...value, b]); };
  if (!S.schema[type]?.fields) return <div className="lines">{value.map((v, i) => <span key={i}><Value type={type} name={name.replace(/s$/, '')} value={v} onChange={x => set(i, x ?? blank(type))} /><button className="x" title="Remove" onClick={() => remove(i)}>×</button></span>)}<button className="ghost" onClick={add}>Add</button></div>;
  return <div className="rows">{value.map((v, i) => { const o = v as JsonObject, ref = (o.ItemId ?? o.HarvestItemId) as string | undefined, it = ref ? itemInfo(ref) : null; return <details key={(o.Id as string) ?? i}><summary>{it && <IconPic icon={it.icon} size={20} />}{it?.name ?? text(o.ItemId ?? o.Id ?? `Entry ${i + 1}`).replaceAll(`${MOD}_`, '')}{typeof o.Price === 'number' && o.Price >= 0 && <small>{o.Price}g</small>}<button className="x" title="Remove" onClick={e => { e.preventDefault(); remove(i); }}>×</button></summary><Fields type={type} value={o} onChange={x => set(i, x)} /></details>; })}<button className="ghost" onClick={add}>Add</button></div>;
}
function DictBox({ type, name, value, onChange }: { type: string; name: string; value: JsonObject; onChange: (v: Json) => void }) {
  const [k, setK] = useState('');
  return <div className="rows">{Object.entries(value).map(([key, v]) => S.schema[base(type)]?.fields ? <details key={key}><summary>{key}<button className="x" title="Remove" onClick={e => { e.preventDefault(); const c = { ...value }; delete c[key]; onChange(c); }}>×</button></summary><Value type={type} name={name} value={v} onChange={x => onChange({ ...value, [key]: x })} /></details> : <span key={key} className="pair"><b>{key}</b><Value type={type} name={name} value={v} onChange={x => onChange({ ...value, [key]: x })} /><button className="x" title="Remove" onClick={() => { const c = { ...value }; delete c[key]; onChange(c); }}>×</button></span>)}
    <span className="pair"><input aria-label={`New ${name} name`} placeholder="Name" value={k} onChange={e => setK(e.target.value)} /><button className="ghost" disabled={!k || k in value} onClick={() => { onChange({ ...value, [k]: blank(type) }); setK(''); }}>Add</button></span></div>;
}
function TextureBox({ name, value, onChange }: { name: string; value: string | null; onChange: (v: Json) => void }) {
  const a = value ? norm(value) : '', ok = a && textureExists(a);
  return <span className="item"><input aria-label={name} value={value ?? ''} placeholder="Built in" onChange={e => onChange(e.target.value || null)} />{ok && <button onClick={() => { S.art = { asset: a, focus: null }; S.view = 'art'; notify(); }}>Draw</button>}
    {ok && !a.startsWith('Mods/') && <button title="Copies the picture so you can redraw it without changing the original" onClick={() => { const size = textureSize(a), had = `Mods/${MOD}/${a.split('/').pop()!.replace(/[^A-Za-z0-9]/g, '')}`, same = S.project!.textures[had], n = same && same.w === size?.w && same.h === size.h ? had : freeTexture(had), src = getImage(a); if (n !== had || !same) { if (!src) return; const c = newCanvas(src.width, src.height); c.getContext('2d', { willReadFrequently: true })!.drawImage(src, 0, 0); addTexture(n, c, true); } onChange(n); }}>Use my own copy</button>}{value && !ok && <small className="bad">No such picture</small>}</span>;
}
export function Fields({ type, value, onChange, first, original }: { type: string; value: JsonObject; onChange: (v: JsonObject) => void; first?: string[]; original?: JsonObject | null }) {
  const all = S.schema[type]?.fields ?? [], top = first ? first.map(n => all.find(f => f.name === n)).filter((f): f is Field => !!f) : all, rest = first ? all.filter(f => !first.includes(f.name)) : [];
  const row = (f: Field) => { const wide = /^(list|dict)</.test(f.type) || (!!S.schema[base(f.type)]?.fields), diff = original && !same(original[f.name], value[f.name]); return <div key={f.name} className={'fieldrow' + (wide ? ' wide' : '')}><span className="name" title={f.doc ?? ''}>{words(f.name)}{diff && <button className="dot" title="Changed. Click to put the original back." aria-label={`Reset ${words(f.name)}`} onClick={() => onChange({ ...value, [f.name]: original[f.name] })} />}</span><div className="control"><Value type={f.type} name={f.name} value={value[f.name]} doc={f.doc} onChange={v => onChange({ ...value, [f.name]: v })} />{f.doc && <small>{f.doc}</small>}</div></div>; };
  return <div className="fields">{top.map(row)}{rest.length > 0 && <details className="more"><summary>More settings<span>{rest.length}</span></summary>{rest.map(row)}</details>}</div>;
}
export const spriteBox = (texture: string, index: number, w: number, h: number) => { const s = textureSize(norm(texture)), c = Math.max(1, Math.floor((s?.w ?? w) / w)); return { x: (index % c) * w, y: Math.floor(index / c) * h, w, h }; };
