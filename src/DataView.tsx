import { useEffect, useMemo, useState } from 'react';
import type { JsonObject } from '../shared/model.ts';
import { MOD, norm, slug } from '../shared/model.ts';
import { MONSTERS, TINTS } from '../shared/monsters.ts';
import { ITEM_TABLES, S, getImage, itemInfo, mapTitle, mapOf, dropTexture, freeTexture, idTaken, setList, textureExists, addTexture, changed, entry, icon, keys, label, loadData, newCanvas, notify, original, setEntry, text, toast, together, useStore } from './store.ts';
import { Fields, ItemOptions, JsonBox, blank } from './forms.tsx';
import { Dialog, IconPic, Search } from './ui.tsx';

const TABLES: [string, string, string[]?][] = [
  ['Data/Objects', 'Items', ['DisplayName', 'Description', 'Price', 'Edibility', 'IsDrink', 'Category', 'Type', 'Texture', 'SpriteIndex', 'Buffs', 'ContextTags', 'CanBeGivenAsGift']],
  ['Data/Crops', 'Crops', ['Seasons', 'DaysInPhase', 'RegrowDays', 'HarvestItemId', 'HarvestMinStack', 'HarvestMaxStack', 'ExtraHarvestChance', 'NeedsWatering', 'IsRaised', 'Texture', 'SpriteIndex']],
  ['Data/FarmAnimals', 'Farm animals', ['DisplayName', 'House', 'RequiredBuilding', 'PurchasePrice', 'SellPrice', 'DaysToMature', 'DaysToProduce', 'ProduceItemIds', 'DeluxeProduceItemIds', 'HarvestType', 'HarvestTool', 'Texture', 'BabyTexture', 'HarvestedTexture', 'Sound']],
  ['Data/FruitTrees', 'Fruit trees'],
  ['Data/BigCraftables', 'Machines and big items', ['DisplayName', 'Description', 'Price', 'CanBePlacedOutdoors', 'CanBePlacedIndoors', 'IsLamp', 'Texture', 'SpriteIndex']],
  ['Data/Machines', 'Machine recipes'],
  ['Data/Weapons', 'Weapons', ['DisplayName', 'Description', 'MinDamage', 'MaxDamage', 'Speed', 'Defense', 'Knockback', 'CritChance', 'CritMultiplier', 'Texture', 'SpriteIndex']],
  ['Data/Tools', 'Tools'], ['Data/Shops', 'Shops', ['Items', 'Owners', 'Currency']],
  ['Data/CookingRecipes', 'Cooking recipes'], ['Data/CraftingRecipes', 'Crafting recipes'], ['Data/Fish', 'Fish'], ['Data/Monsters', 'Enemies'],
  ['Data/Buildings', 'Farm buildings', ['Name', 'Description', 'Builder', 'BuildCost', 'BuildMaterials', 'BuildDays', 'Size', 'Texture']],
  ['Data/Furniture', 'Furniture'], ['Data/Locations', 'Places', ['DisplayName', 'Fish', 'Forage', 'MinDailyForageSpawn', 'MaxDailyForageSpawn', 'MaxSpawnedForageAtOnce', 'ArtifactSpots', 'Music', 'CanPlantHere']],
  ['Data/mail', 'Letters'], ['Data/hats', 'Hats'], ['Data/Boots', 'Boots'], ['Data/Shirts', 'Shirts', ['DisplayName', 'Description', 'Price', 'Texture', 'SpriteIndex', 'HasSleeves', 'CanBeDyed']],
];
/** What the New button makes in each table, and what a new one starts out as. */
const NEW: Record<string, [string, string]> = {
  'Data/Objects': ['item', ''], 'Data/Crops': ['crop', ''], 'Data/Monsters': ['enemy', 'Green Slime'], 'Data/Fish': ['fish', '145'], 'Data/FruitTrees': ['fruit tree', '628'], 'Data/FarmAnimals': ['farm animal', 'White Chicken'],
  'Data/BigCraftables': ['machine or placeable', '12'], 'Data/Weapons': ['weapon', '0'], 'Data/Furniture': ['furniture', '0'], 'Data/CookingRecipes': ['cooking recipe', 'Fried Egg'], 'Data/CraftingRecipes': ['crafting recipe', 'Wood Fence'],
  'Data/mail': ['letter', ''], 'Data/hats': ['hat', '0'], 'Data/Boots': ['pair of boots', '504'], 'Data/Shirts': ['shirt', '1000'], 'Data/Shops': ['shop', 'SeedShop'], 'Data/Buildings': ['farm building', 'Well'],
};
/** Column names for the game's slash-separated text tables. */
const COLUMNS: Record<string, string[]> = {
  'Data/Fish': ['Name', 'Difficulty (0 to 100)', 'Movement', 'Smallest size', 'Largest size', 'Times', 'Seasons', 'Weather', 'Unused', 'Depth for best chance', 'Chance to appear', 'Chance lost per depth', 'Fishing level needed', 'First catch allowed'],
  'Data/CookingRecipes': ['Ingredients (item ID, then amount)', 'Unused', 'Makes (item ID, then amount)', 'How it unlocks', 'Name shown'],
  'Data/CraftingRecipes': ['Ingredients (item ID, then amount)', 'Unused', 'Makes (item ID, then amount)', 'Makes a placeable machine', 'How it unlocks', 'Name shown'],
  'Data/Furniture': ['Name', 'Kind', 'Picture size', 'Solid size', 'Rotations', 'Price', 'Where it can go', 'Name shown', 'Picture position', 'Picture', 'Hide from random shops', 'Tags'],
  'Data/Monsters': ['Health', 'Damage', 'Fewest coins', 'Most coins', 'Flies', 'Time between turns', 'Drops (item ID, then chance)', 'Defense', 'Jitteriness', 'Notices players from', 'Speed', 'Miss chance', 'Lives in mines', 'Experience', 'Name shown'],
  'Data/Boots': ['Name', 'Description', 'Price', 'Defense', 'Immunity', 'Colour', 'Name shown', 'Colour picture', 'Picture position', 'Picture'],
  'Data/hats': ['Name', 'Description', 'Show hair', 'Ignore hair offset', 'Tags', 'Name shown', 'Picture position', 'Picture'],
  'Data/Quests': ['Type', 'Title', 'Details', 'Goal', 'Trigger', 'Next quest', 'Gold reward', 'Reward description', 'Can be cancelled', 'Reaction'],
};

export function DataView() {
  useStore(); const [q, setQ] = useState(''), [make, setMake] = useState<null | 'item' | 'crop' | 'copy' | 'new'>(null), asset = S.dataAsset;
  const extra = useMemo(() => Object.entries(S.index.data).filter(([k, v]) => v.kind === 'dict' && !TABLES.some(t => t[0] === k) && k !== 'Data/Characters' && k !== 'Data/Quests' && !k.startsWith('Data/Festivals/')).map(([k]) => k), []);
  useEffect(() => { void loadData(asset); setQ(''); }, [asset]);
  const type = S.index.data[asset]?.type ?? 'string', table = TABLES.find(t => t[0] === asset), ready = original(asset) || !S.index.data[asset];
  const list = ready ? keys(asset).filter(k => (label(asset, k) + ' ' + k).toLowerCase().includes(q.toLowerCase())) : [];
  const key = S.dataKey, val = key != null ? entry(asset, key) : undefined, isNew = key != null && original(asset)?.[key] === undefined;
  const open = (a: string, k: string | null = null) => { S.dataAsset = a; S.dataKey = k; notify(); };
  return <div className="world data"><ItemOptions />
    <nav className="list slim"><div className="scroll">{TABLES.map(([a, n]) => <button key={a} className={'row' + (a === asset ? ' on' : '')} onClick={() => open(a)}>{n}{changed(a) && <i className="dot" />}</button>)}
      <details open={extra.includes(asset)}><summary>All other game data<span>{extra.length}</span></summary>{extra.map(a => <button key={a} className={'row' + (a === asset ? ' on' : '')} onClick={() => open(a)}>{a.replace(/^Data\//, '')}{changed(a) && <i className="dot" />}</button>)}</details></div></nav>
    <nav className="list"><div className="split">{NEW[asset] && <button className="primary" onClick={() => setMake(asset === 'Data/Crops' ? 'crop' : asset === 'Data/Objects' ? 'item' : 'new')}>New {NEW[asset][0]}</button>}<button disabled={!val} onClick={() => setMake('copy')}>Copy as new</button></div>
      <Search value={q} onChange={setQ} placeholder={`Find in ${(table?.[1] ?? 'this table').toLowerCase()}`} />
      <div className="scroll">{!ready && <p className="note">Loading…</p>}{list.slice(0, 400).map(k => { const ic = icon(asset, k); return <button key={k} className={'row' + (k === key ? ' on' : '')} onClick={() => open(asset, k)}>{ic && <IconPic icon={ic} size={28} />}<span>{label(asset, k)}</span>{changed(asset, k) && <i className="dot" />}</button>; })}{list.length > 400 && <p className="note">Showing the first 400. Search to narrow this down.</p>}{ready && !list.length && <p className="note">Nothing matches.</p>}</div></nav>
    <main className="sheetpane">{key == null || val === undefined ? <div className="empty">Choose something on the left to edit it.</div> : <div className="form" key={asset + key}>
      <header>{icon(asset, key) && <IconPic icon={icon(asset, key)} size={64} />}<div><h2>{label(asset, key)}</h2><small>{key.replaceAll(MOD, S.project!.uniqueId)}</small></div>
        {changed(asset, key) && <button className="danger" onClick={() => { together('data', () => { if (isNew) unshelve(asset, key); setEntry(asset, key, undefined); if (isNew && S.project!.monsters?.[key]) { const { [key]: _, ...rest } = S.project!.monsters; setList('monsters', rest, 'data'); setList('placed', S.project!.placed?.filter(t => t.ref !== key), 'data'); dropTexture(`Characters/Monsters/${key}`); } }); if (isNew) open(asset); }}>{isNew ? 'Delete' : 'Put the original back'}</button>}
        {(() => { const i = icon(asset, key); return i && <button onClick={() => { S.art = { asset: i.texture.split('#')[0], focus: { x: i.x, y: i.y, w: i.w, h: i.h } }; S.view = 'art'; notify(); }}>Draw picture</button>; })()}</header>
      <Editor asset={asset} k={key} type={type} first={table?.[2]} /></div>}</main>
    {make === 'new' && <MakeFrom asset={asset} close={() => setMake(null)} />}
    {make && make !== 'new' && <Make kind={make} asset={asset} from={key} close={() => setMake(null)} />}
  </div>;
}

/** Takes something that is about to go off every shop's shelves, so players never find an "Error Item" there. */
function unshelve(asset: string, key: string) {
  const kind = ITEM_TABLES.find(([, a]) => a === asset)?.[0]; if (!kind) return; const ids = [`(${kind})${key}`, ...(kind === 'O' ? [key] : [])];
  for (const [shop, v] of Object.entries(S.project!.data['Data/Shops'] ?? {})) { const items = (v as JsonObject | null)?.Items as JsonObject[] | undefined, left = items?.filter(i => !ids.includes(i.ItemId as string)); if (left && left.length < items!.length) setEntry('Data/Shops', shop, { ...(v as JsonObject), Items: left }); }
}
export function Editor({ asset, k, type, first }: { asset: string; k: string; type: string; first?: string[] }) {
  const v = entry(asset, k);
  if (typeof v === 'string') {
    const cols = COLUMNS[asset]; if (!cols) return <textarea className="big" aria-label={k} value={text(v)} onChange={e => setEntry(asset, k, e.target.value)} />;
    const parts = v.split('/');
    const base = asset === 'Data/Monsters' ? S.project!.monsters?.[k] : undefined;
    return <div className="fields">{base && <div className="fieldrow"><span className="name">Behaves like</span><div className="control"><select aria-label="Behaves like" value={base} onChange={e => setList('monsters', { ...S.project!.monsters, [k]: e.target.value }, 'data')}><EnemyOptions /></select><small>How it moves and attacks. Its picture must be laid out the same way.</small></div></div>}
      {cols.map((c, i) => c !== 'Unused' && <div key={c} className={'fieldrow' + (asset === 'Data/Monsters' && i === 6 ? ' wide' : '')}><span className="name">{c === 'Drops (item ID, then chance)' ? 'Drops' : c}</span><div className="control">{asset === 'Data/Monsters' && i === 6 ? <Drops value={parts[6] ?? ''} onChange={d => { const p = [...parts]; p[6] = d; setEntry(asset, k, p.join('/')); }} /> : asset === 'Data/Monsters' && (i === 4 || i === 12) ? <input type="checkbox" aria-label={c} checked={parts[i] === 'true'} onChange={e => { const p = [...parts]; p[i] = String(e.target.checked); setEntry(asset, k, p.join('/')); }} /> : <input aria-label={c} value={text(parts[i] ?? '')} onChange={e => { const p = [...parts]; while (p.length <= i) p.push(''); p[i] = e.target.value.replace(/\//g, ''); setEntry(asset, k, p.join('/')); }} />}</div></div>)}</div>;
  }
  if (S.schema[type]?.fields && v && typeof v === 'object') return <Fields type={type} value={v as JsonObject} first={first} original={original(asset)?.[k] as JsonObject | undefined} onChange={x => setEntry(asset, k, x)} />;
  return <JsonBox label={k} value={v ?? null} onChange={x => setEntry(asset, k, x)} />;
}

/** Simple starter art, so a new thing is visible in game before it has been drawn. */
function starter(kind: 'item' | 'seeds' | 'crop') {
  const c = newCanvas(kind === 'crop' ? 128 : 16, kind === 'crop' ? 32 : 16), g = c.getContext('2d', { willReadFrequently: true })!, p = (col: string, x: number, y: number, w: number, h: number) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  if (kind === 'item') { p('#3b1f2b', 4, 5, 8, 9); p('#3b1f2b', 3, 6, 10, 7); p('#e0a33a', 4, 6, 8, 7); p('#f7d27c', 5, 7, 3, 2); p('#b06f22', 5, 12, 6, 1); p('#2e4a21', 7, 2, 2, 4); p('#5b8c3a', 9, 2, 3, 2); }
  if (kind === 'seeds') { p('#4a2f1c', 3, 2, 10, 13); p('#e8d3a2', 4, 3, 8, 11); p('#c9a566', 4, 3, 8, 2); p('#5b8c3a', 7, 7, 2, 5); p('#5b8c3a', 5, 7, 2, 2); p('#5b8c3a', 9, 6, 2, 2); }
  if (kind === 'crop') for (let i = 0; i < 8; i++) { const x = i * 16; if (i < 2) { p('#e8d3a2', x + 6, 27, 2, 1); p('#e8d3a2', x + 9, 28 + i % 2, 1, 1); continue; } const h = [0, 0, 4, 8, 13, 17, 17, 17][i]; p('#2e4a21', x + 7, 29 - h, 2, h); for (let y = 0; y < h - 2; y += 4) { p('#5b8c3a', x + 7 - Math.min(4, h / 3 | 0) , 29 - h + y, Math.min(4, h / 3 | 0), 2); p('#7fb04e', x + 9, 27 - h + y + 3, Math.min(4, h / 3 | 0), 2); } if (i >= 5) { p('#3b1f2b', x + 5, 11, 6, 6); p('#e0a33a', x + 6, 12, 4, 4); } }
  return c;
}

function Make({ kind, asset, from, close }: { kind: 'item' | 'crop' | 'copy'; asset: string; from: string | null; close: () => void }) {
  const [name, setName] = useState(''), [price, setPrice] = useState(50), [shop, setShop] = useState('SeedShop'), [season, setSeason] = useState('Spring'), [days, setDays] = useState(6), id = `${MOD}_${slug(name)}`;
  useEffect(() => { void loadData('Data/Shops'); void loadData('Data/Crops'); }, []);
  const taken = [id, id + 'Seeds'].some(k => idTaken(asset, k) || (kind !== 'copy' && idTaken('Data/Objects', k)));
  const item = (n: string, extra: JsonObject): JsonObject => ({ ...(blank('ObjectData') as JsonObject), Name: n, DisplayName: n, Description: 'Something new.', Type: 'Basic', ...extra });
  const sell = (itemId: string, cost: number, condition: string | null) => { if (!shop) return; const s = structuredClone(entry('Data/Shops', shop)) as JsonObject; s.Items = [...(s.Items as JsonObject[]), { ...(blank('ShopItemData') as JsonObject), Id: itemId, ItemId: `(O)${itemId}`, Price: cost, Condition: condition }]; setEntry('Data/Shops', shop, s); };
  function create() {
    const n = name.trim(), art = (s: string, c: HTMLCanvasElement) => { const t = freeTexture(`Mods/${MOD}/${slug(name)}${s}`); addTexture(t, c); return t; }; let open = id;
    if (kind === 'copy') { const c = structuredClone(entry(asset, from!))!; if (c && typeof c === 'object' && !Array.isArray(c)) { if ('Name' in c) c.Name = n; if ('DisplayName' in c) c.DisplayName = n; } setEntry(asset, id, c); }
    else if (kind === 'item') { setEntry('Data/Objects', id, item(n, { Price: price, Texture: art('', starter('item')) })); sell(id, price * 2, null); }
    else {
      const [fruit, seeds, plant] = [art('', starter('item')), art('Seeds', starter('seeds')), art('Crop', starter('crop'))]; open = id + 'Seeds';
      setEntry('Data/Objects', id, item(n, { Price: price, Category: -75, Edibility: 15, Texture: fruit }));
      setEntry('Data/Objects', open, item(`${n} Seeds`, { Type: 'Seeds', Category: -74, Price: Math.ceil(price / 4), Texture: seeds, Description: `Plant these in ${season.toLowerCase()}. Takes ${days} days to mature.` }));
      const phases = [0, 1, 2, 3].map(i => Math.floor(days / 4) + (i < days % 4 ? 1 : 0)).filter(Boolean);
      setEntry('Data/Crops', open, { ...(blank('CropData') as JsonObject), Seasons: [season], DaysInPhase: phases, HarvestItemId: id, Texture: plant, SpriteIndex: 0 });
      sell(open, Math.ceil(price / 2), `SEASON ${season}`);
    }
    S.dataKey = open; close(); toast(`${n} added. Use Draw picture to give it your own look.`); notify();
  }
  return <Dialog title={kind === 'crop' ? 'New crop' : kind === 'item' ? 'New item' : `Copy ${from ? label(asset, from) : ''}`} close={close}>
    <label className="field">Name<input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={kind === 'crop' ? 'Moon Melon' : ''} /></label>
    {kind !== 'copy' && <label className="field">{kind === 'crop' ? 'The harvest sells for' : 'Sells for'}<input type="number" min={0} value={price} onChange={e => setPrice(Math.max(0, Math.round(+e.target.value)))} /></label>}
    {kind === 'crop' && <div className="two"><label className="field">Grows in<select value={season} onChange={e => setSeason(e.target.value)}>{['Spring', 'Summer', 'Fall', 'Winter'].map(s => <option key={s}>{s}</option>)}</select></label><label className="field">Days to grow<input type="number" min={1} max={27} value={days} onChange={e => setDays(+e.target.value)} /></label></div>}
    {kind !== 'copy' && <label className="field">{kind === 'crop' ? 'Seeds sold at' : 'Sold at'}<ShopSelect value={shop} onChange={setShop} /></label>}
    {taken && slug(name) && <p className="bad">You already have something with that name.</p>}
    <footer><button onClick={close}>Cancel</button><button className="primary" disabled={!slug(name) || taken || !(days >= 1 && days <= 27) || (kind !== 'copy' && !original('Data/Shops'))} onClick={() => together('data', create)}>Create</button></footer></Dialog>;
}

const ShopSelect = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <select value={value} onChange={e => onChange(e.target.value)}><option value="">Not sold anywhere</option><option value="SeedShop">Pierre's shop</option><option value="AdventureShop">Marlon's guild</option><option value="FishShop">Willy's shop</option><option value="Blacksmith">Clint's shop</option><option value="Carpenter">Robin's shop</option><option value="Saloon">Gus's saloon</option><option value="AnimalShop">Marnie's ranch</option></select>;
export const EnemyOptions = () => <>{Object.keys(MONSTERS).map(k => <option key={k} value={k}>{k}</option>)}</>;
/** Enemy loot, stored by the game as "itemId chance itemId chance". */
function Drops({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const p = value.split(' ').filter(Boolean), rows = Array.from({ length: Math.ceil(p.length / 2) }, (_, i) => [p[i * 2], p[i * 2 + 1] ?? '1']), put = (r: string[][]) => onChange(r.map(x => x.join(' ')).join(' '));
  return <div className="stops">{rows.map(([id, chance], i) => { const it = itemInfo(id); return <span key={i} className="item"><IconPic icon={it?.icon ?? null} size={24} /><input aria-label="Dropped item" list="items" value={id} onChange={e => put(rows.map((r, n) => n === i ? [e.target.value.replace(/\s/g, '') || '0', r[1]] : r))} /><input className="tiny" type="number" aria-label="Chance in 100" min={0} max={100} step="any" value={Math.round(+chance * 1e4) / 100} onChange={e => put(rows.map((r, n) => n === i ? [r[0], String(Math.max(0, Math.min(100, +e.target.value)) / 100)] : r))} />%<small>{it?.name ?? ''}</small><button className="x" title="Remove" onClick={() => put(rows.filter((_, n) => n !== i))}>×</button></span>; })}<button className="ghost" onClick={() => put([...rows, ['766', '0.5']])}>Add a drop</button></div>;
}

const crop = (asset: string, x: number, y: number, w: number, h: number) => { const c = newCanvas(w, h), src = getImage(asset); if (src) c.getContext('2d', { willReadFrequently: true })!.drawImage(src, x, y, w, h, 0, 0, w, h); return c; };
/** Makes a new entry from an existing one, with its own copy of the picture so the original is never touched. */
function MakeFrom({ asset, close }: { asset: string; close: () => void }) {
  useStore();
  const [noun, first] = NEW[asset], letter = asset === 'Data/mail', [name, setName] = useState(''), [from, setFrom] = useState(first), [body, setBody] = useState('Dear @,^I found this and thought of you.^   -A friend'), [gift, setGift] = useState(''), [shop, setShop] = useState(''), [cost, setCost] = useState(500), [place, setPlace] = useState('Beach'), id = `${MOD}_${slug(name)}`;
  const kind = ITEM_TABLES.find(([, a]) => a === asset)?.[0]; // the letter the game puts before IDs of this kind
  const enemy = asset === 'Data/Monsters', fish = asset === 'Data/Fish', tree = asset === 'Data/FruitTrees', animal = asset === 'Data/FarmAnimals';
  useEffect(() => { for (const a of ['Data/Shops', 'Data/Objects', 'Data/Locations', 'Strings/FarmAnimals', 'Strings/Buildings']) void loadData(a); }, []);
  // ask for the pictures early, so they are ready to copy
  const pic = (fish || tree) ? icon('Data/Objects', from) : icon(asset, from), src = tree ? 'TileSheets/fruitTrees' : pic?.texture, ready = letter || !src || !!getImage(src) && (!pic || !!getImage(pic.texture));
  const taken = idTaken(asset, id) || ((fish || tree) && idTaken('Data/Objects', id)) || (tree && idTaken('Data/Objects', `${id}Sapling`)), options = enemy ? Object.keys(MONSTERS) : keys(asset).filter(k => original(asset)?.[k] !== undefined);
  function create() {
    const n = name.trim(), clean = n.replace(/\//g, ''), tex = freeTexture(`Mods/${MOD}/${slug(name)}`); let open = id;
    const copy = structuredClone(entry(asset, from)) ?? '', object = (key: string, like: string, extra: JsonObject) => { const o = structuredClone(entry('Data/Objects', like)) as JsonObject, i = icon('Data/Objects', like)!, t = freeTexture(`Mods/${MOD}/${key.slice(MOD.length + 1)}`); addTexture(t, crop(i.texture, i.x, i.y, i.w, i.h), true); setEntry('Data/Objects', key, { ...o, Texture: t, SpriteIndex: 0, ...extra }); };
    if (letter) setEntry(asset, id, `${body.replace(/\n/g, '^')}${gift ? ` %item id ${/^\(/.test(gift) ? gift : `(O)${gift}`} 1 %%` : ''}[#]${clean}`);
    else if (enemy) {
      const p = (copy as string).split('/'), t = textureExists(`Characters/Monsters/${from}`) ? `Characters/Monsters/${from}` : 'Characters/Monsters/Green Slime', look = TINTS[from] ? `${t}${TINTS[from]}` : t, i = getImage(look)!; p[14] = clean; addTexture(`Characters/Monsters/${id}`, crop(look, 0, 0, i.width, i.height), true);
      setEntry(asset, id, p.join('/')); setList('monsters', { ...S.project!.monsters, [id]: from }, 'data');
    } else if (fish) {
      object(id, from, { Name: n, DisplayName: n, Description: 'A new kind of fish.' }); const p = (copy as string).split('/'); p[0] = clean; setEntry(asset, id, p.join('/'));
      const l = structuredClone(entry('Data/Locations', place)) as JsonObject; l.Fish = [...((l.Fish as JsonObject[] | null) ?? []), { ...(blank('SpawnFishData') as JsonObject), Id: id, ItemId: `(O)${id}` }]; setEntry('Data/Locations', place, l);
    } else if (tree) {
      const fruit = id, data = copy as JsonObject, old = ((data.Fruit as JsonObject[])[0].ItemId as string).replace('(O)', ''); open = `${id}Sapling`;
      object(fruit, old, { Name: n, DisplayName: n, Description: 'A new kind of fruit.' }); object(open, from, { Name: `${n} Sapling`, DisplayName: `${n} Sapling`, Description: `Takes 28 days to grow into a ${n} tree.` });
      const row = (data.TextureSpriteRow as number) ?? 0, bark = freeTexture(`${tex}Tree`); addTexture(bark, crop('TileSheets/fruitTrees', 0, row * 80, 432, 80), true);
      setEntry(asset, open, { ...data, DisplayName: n, Texture: bark, TextureSpriteRow: 0, Fruit: [{ ...(data.Fruit as JsonObject[])[0], ItemId: `(O)${fruit}` }] });
      const s = structuredClone(entry('Data/Shops', 'SeedShop')) as JsonObject; s.Items = [...(s.Items as JsonObject[]), { ...(blank('ShopItemData') as JsonObject), Id: open, ItemId: `(O)${open}`, Price: 4000 }]; setEntry('Data/Shops', 'SeedShop', s);
    } else if (typeof copy === 'string') {
      const p = copy.split('/'), cols = COLUMNS[asset] ?? []; cols.forEach((c, i) => { if (/^(Name|Name shown|Title)$/.test(c)) { while (p.length <= i) p.push(''); p[i] = clean; } });
      if (/Recipes$/.test(asset)) p[asset.includes('Cooking') ? 3 : 4] = 'default';
      if (asset === 'Data/Furniture' && pic) { const w = pic.w / 16, h = pic.h / 16; addTexture(tex, crop(pic.texture, pic.x, pic.y, pic.w, pic.h), true); p[2] = `${w} ${h}`; p[4] = '1'; p[8] = '0'; p[9] = tex.replaceAll('/', '\\'); }
      if (/hats|Boots/.test(asset) && pic) { const hat = asset === 'Data/hats', h = hat ? 80 : 16; while (p.length < (hat ? 8 : 10)) p.push(''); addTexture(tex, crop(pic.texture, pic.x, pic.y, pic.w, h), true); p[1] = `A new ${noun}.`; p[hat ? 6 : 8] = '0'; p[hat ? 7 : 9] = tex.replaceAll('/', '\\'); }
      setEntry(asset, id, p.join('/'));
    } else {
      const c = copy as JsonObject; for (const f of ['Name', 'DisplayName', 'ShopDisplayName']) if (f in c && c[f] !== null) c[f] = n; if ('Description' in c && c.Description) c.Description = `A new ${noun}.`;
      if (animal) { for (const f of ['Texture', 'BabyTexture', 'HarvestedTexture']) { const t = f === 'Texture' ? ((c[f] as string) || `Animals/${from}`) : c[f] as string | null, i = t && getImage(t); if (!i) continue; const mine = freeTexture(`${tex}${f === 'Texture' ? '' : f.replace('Texture', '')}`); addTexture(mine, crop(norm(t), 0, 0, i.width, i.height), true); c[f] = mine; } }
      else if (asset === 'Data/Shirts' && pic) { const wide = getImage(pic.texture)!.width / 2, own = newCanvas(16, 32), g = own.getContext('2d', { willReadFrequently: true })!; g.drawImage(getImage(pic.texture)!, pic.x, pic.y, 8, 32, 0, 0, 8, 32); g.drawImage(getImage(pic.texture)!, pic.x + wide, pic.y, 8, 32, 8, 0, 8, 32); addTexture(tex, own, true); c.Texture = tex; c.SpriteIndex = 0; }
      else if (pic && 'Texture' in c) { addTexture(tex, crop(pic.texture, pic.x, pic.y, pic.w, pic.h), true); c.Texture = tex; if ('SpriteIndex' in c) c.SpriteIndex = 0; }
      setEntry(asset, id, c);
    }
    if (kind && shop) { const s = structuredClone(entry('Data/Shops', shop)) as JsonObject; s.Items = [...(s.Items as JsonObject[]), { ...(blank('ShopItemData') as JsonObject), Id: id, ItemId: `(${kind})${id}`, Price: cost }]; setEntry('Data/Shops', shop, s); }
    S.dataKey = open; close(); notify();
    toast(enemy ? `${n} added. Put it on a map from World, under Enemies.` : fish ? `${n} can now be caught at ${mapTitle(mapOf(place) ?? place)}.` : tree ? `${n} added. Pierre sells the sapling.` : letter ? `${n} added. Send it with a blueprint.` : `${n} added.`);
  }
  // baby and sheared pictures are separate files
  if (animal) for (const f of ['BabyTexture', 'HarvestedTexture']) { const t = (entry(asset, from) as JsonObject | undefined)?.[f] as string | null; if (t) getImage(t); }
  return <Dialog title={`New ${noun}`} close={close}>
    <label className="field">{letter ? 'Title' : 'Name'}<input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={enemy ? 'Thorn Bat' : ''} /></label>
    {letter ? <><label className="field">What it says<textarea value={body.replaceAll('^', '\n')} onChange={e => setBody(e.target.value.replace(/\n/g, '^'))} /><small>@ becomes the player's name.</small></label><label className="field">Gift inside (item ID, or leave empty)<input list="items" value={gift} onChange={e => setGift(e.target.value)} /></label></>
      : <label className="field">{enemy ? 'Behaves like' : 'Start from'}<span className="item">{pic && <IconPic icon={pic} size={40} />}<select value={from} onChange={e => setFrom(e.target.value)}>{options.map(k => <option key={k} value={k}>{fish || tree ? label('Data/Objects', k) : label(asset, k)}</option>)}</select></span><small>{enemy ? 'It moves and attacks the same way. Its name, strength, drops and picture are yours.' : 'You get your own copy of the values and the picture to change.'}</small></label>}
    {fish && <label className="field">Found at<select value={place} onChange={e => setPlace(e.target.value)}>{keys('Data/Locations').filter(k => k !== 'Default').map(k => <option key={k} value={k}>{mapTitle(mapOf(k) ?? k)}</option>)}</select></label>}
    {kind && <div className="two"><label className="field">Sold at<ShopSelect value={shop} onChange={setShop} /></label>{shop && <label className="field">Price<input type="number" min={0} value={cost} onChange={e => setCost(Math.max(0, Math.round(+e.target.value)))} /></label>}</div>}
    {taken && slug(name) && <p className="bad">You already have something with that name.</p>}
    <footer><button onClick={close}>Cancel</button><button className="primary" disabled={!slug(name) || taken || !ready || ((tree || !!shop) && !original('Data/Shops'))} onClick={() => together('data', create)}>Create</button></footer></Dialog>;
}
