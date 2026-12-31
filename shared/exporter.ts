// Turns a project into a Content Patcher mod. Only differences from the original game are written.
import type { Json, JsonObject, Layer, MapDoc, Project, Step } from './model.ts';
import { MOD, formatWarp, isNewMap, parseWarps, same, sheetOf, turnOf, turned } from './model.ts';
import { ACTIONS, CHECKS, TRIGGERS, allSteps, findCard, needsCode, problems, questRewards, type ArgType } from './blueprints.ts';
import { keyFor, languageFiles, visitEntry } from './translate.ts';
import { publicProps } from './terrain.ts';
import { toTmx } from './tmx.ts';

export interface Pixels { width: number; height: number; data: Uint8Array }
export interface ExportSource {
  map(asset: string): MapDoc;
  originalMap(asset: string): MapDoc | null;
  originalData(asset: string): Record<string, Json> | null;
  texture(asset: string): Pixels;
  originalTexture(asset: string): Pixels | null;
  textureSize(asset: string): { w: number; h: number };
  encodePng(p: Pixels): Uint8Array;
  /** The other mods this project is built on, if any. */
  mods?: { id: string; name: string }[];
  /** Whether the game itself has this file, without any mods. */
  inGame?(kind: 'maps' | 'textures' | 'data', asset: string): boolean;
  /** Whether other mods have changed a file, in the copy of the game this project is built on. */
  modded?(kind: 'maps' | 'textures' | 'data', asset: string): boolean;
}
export interface ExportResult { files: Record<string, string | Uint8Array>; warnings: string[]; /** How many Content Patcher changes there are. */ changes: number; /** Files for the compiled half of the mod. */ codeFiles: Record<string, string>; /** Other mods that players must have. */ needs: string[]; /** Names of translated text. */ keyOf?: Map<string, string> }

const file = (asset: string) => asset.replace(`${MOD}/`, '').replace(`${MOD}_`, '').replace(/^Mods\//, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 100);
/** Gives every asset a file name of its own. Capital letters don't count, because they don't on Windows and macOS. */
function namer(taken: Iterable<string> = []) {
  const used = new Set([...taken].map(s => s.toLowerCase())), names = new Map<string, string>();
  return (asset: string) => { const hit = names.get(asset); if (hit) return hit; const base = file(asset); let name = base; for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}_${n}`; used.add(name.toLowerCase()); names.set(asset, name); return name; };
}
const isObj = (v: unknown): v is JsonObject => !!v && typeof v === 'object' && !Array.isArray(v);
const hasIds = (v: Json | undefined): v is JsonObject[] => Array.isArray(v) && v.length > 0 && v.every(e => isObj(e) && typeof e.Id === 'string') && new Set(v.map(e => (e as JsonObject).Id)).size === v.length;
const dropNulls = (v: Json): Json => Array.isArray(v) ? v.map(dropNulls) : isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, dropNulls(x)])) : v;

/** SMAPI refuses versions that aren't written like 1.0 or 1.2.3-beta. */
export const goodVersion = (v: string) => /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8}))?(-[a-z0-9]+([.-][a-z0-9]+)*)?$/i.test(v);
/** Pictures inside another mod's own folder. The game only lets that mod's maps use them. */
export const isPrivate = (image: string) => image.startsWith('SMAPI/');

export function exportProject(p: Project, src: ExportSource): ExportResult {
  if (!goodVersion(p.version)) throw new Error(`"${p.version}" isn't a version SMAPI understands. Use numbers with dots, such as 1.0.0, under Mod details.`);
  if (!p.name.trim() || !p.author.trim()) throw new Error('Give the mod a name and an author under Mod details.');
  const changes: JsonObject[] = [], files: ExportResult['files'] = {}, warnings: string[] = [];
  /** Changes to a file that other mods also change go last, because they were made on top of those changes. */
  const late: JsonObject = p.withMods ? { Priority: 'Late' } : {}, language = languageFiles(p, src.originalData), needs = new Set<string>();
  const literal = (s: string) => s.replaceAll(MOD, p.uniqueId);

  // --- art ---
  const mapSheets = new Set<string>();
  for (const asset of p.maps) for (const s of src.map(asset).sheets) mapSheets.add(s.image);
  // the game looks beside a map for its pictures first, so ours can't be called "paths" when the map also uses the game's
  const artFile = namer(), mapName = namer(), sheetFile = namer([...mapSheets].filter(s => !s.includes(MOD)).map(s => s.replace(/^Maps\//, '')));
  for (const [asset, info] of Object.entries(p.textures)) {
    const now = src.texture(asset), old = info.isNew ? null : src.originalTexture(asset);
    const path = `assets/art/${artFile(asset)}.png`;
    if (!old) {
      files[path] = src.encodePng(now);
      changes.push({ LogName: `Add art ${asset}`, Action: 'Load', Target: asset, FromFile: path });
      if (mapSheets.has(asset) && asset.includes(MOD)) files[`assets/maps/${sheetFile(asset)}.png`] = files[path];
      continue;
    }
    const areas = changedAreas(old, now);
    if (!areas.length) continue;
    // ship only the redrawn parts, never the game's own art
    const part: Pixels = { width: now.width, height: now.height, data: new Uint8Array(now.data.length) };
    for (const a of areas) for (let y = a.Y; y < a.Y + a.Height; y++) part.data.set(now.data.subarray((y * now.width + a.X) * 4, (y * now.width + a.X + a.Width) * 4), (y * now.width + a.X) * 4);
    files[path] = src.encodePng(part);
    for (const a of areas) changes.push({ LogName: `Redraw ${asset}`, Action: 'EditImage', Target: asset, ...late, FromFile: path, FromArea: { ...a }, ToArea: { ...a }, PatchMode: 'Replace' });
  }

  // --- maps ---
  const image = (img: string) => img.includes(MOD) ? `${sheetFile(img)}.png` : `${img.replace(/^Maps\//, '')}.png`;
  const tmx = (d: MapDoc) => literal(toTmx(d, image, src.textureSize));
  for (const asset of p.maps) {
    const doc = src.map(asset), old = isNewMap(asset) ? null : src.originalMap(asset);
    const path = `assets/maps/${mapName(asset)}.tmx`;
    if (!old) {
      const d: MapDoc = { ...doc, props: { ...doc.props }, sheets: usedSheets(doc) };
      const objects = doc.layers.find(l => l.id === 'Paths');
      if (objects?.cells.some(Boolean) && !d.props.Outdoors) d.props.forceLoadObjects = 'T'; // the game skips objects indoors otherwise
      files[path] = tmx(d);
      changes.push({ LogName: `Add area ${asset}`, Action: 'Load', Target: asset, FromFile: path });
      continue;
    }
    const { overlay, removed, tiles: all } = diffMap(old, doc), name = asset.slice(5).replace(/([a-z])([A-Z])/g, '$1 $2'), tiles = all.filter(t => old.sheets.some(q => q.id === t.SetTilesheet && q.image === doc.sheets.find(x => x.id === q.id)?.image));
    if (tiles.length < all.length) warnings.push(`"${name}" has ${all.length - tiles.length} tiles from another mod's own pictures, which were left out because this project isn't built on that mod. Turn on your other mods under "Game and mods", or put the original map back.`);
    if (doc.w !== old.w || doc.h !== old.h) warnings.push(`"${name}" is ${doc.w} by ${doc.h} tiles here but ${old.w} by ${old.h} in the game, so parts of it may not line up. Put the original map back if you didn't mean that.`);
    const patch: JsonObject = { LogName: `Edit ${asset}`, Action: 'EditMap', Target: asset, ...late }, bare = Object.keys(patch).length;
    if (overlay) {
      files[path] = tmx(overlay);
      Object.assign(patch, { FromFile: path, FromArea: { X: 0, Y: 0, Width: doc.w, Height: doc.h }, ToArea: { X: 0, Y: 0, Width: doc.w, Height: doc.h }, PatchMode: 'Overlay' });
    }
    if (removed.length || tiles.length) patch.MapTiles = [...removed, ...tiles];
    for (const t of tiles) { const id = /^SMAPI\/([^/]+)\//.exec(doc.sheets.find(q => q.id === t.SetTilesheet)?.image ?? '')?.[1].toLowerCase(), owner = src.mods?.find(m => m.id.toLowerCase() === id); if (owner) needs.add(owner.id); }
    const before = parseWarps(old.props.Warp).map(formatWarp), after = parseWarps(doc.props.Warp).map(formatWarp);
    const edited: JsonObject = {};
    if (before.every(w => after.includes(w))) { const add = after.filter(w => !before.includes(w)); if (add.length) patch.AddWarps = add; }
    else edited.Warp = after.join(' ');
    for (const k of new Set([...Object.keys(old.props), ...Object.keys(doc.props)])) if (k !== 'Warp' && old.props[k] !== doc.props[k]) edited[k] = doc.props[k] ?? null;
    if (Object.keys(edited).length) patch.MapProperties = edited;
    if (Object.keys(patch).length > bare) changes.push(patch);
  }

  // --- data ---
  for (const [asset, mine] of Object.entries(p.data)) {
    const original = src.originalData(asset), entries = language ? Object.fromEntries(Object.entries(mine).map(([k, v]) => [k, v === null || same(original?.[k], v) ? v : visitEntry(asset, k, v, original?.[k], (_, t, spot) => { const key = language.keyOf.get(keyFor(t, spot)); return key ? `{{i18n:${key}}}` : t; })])) : mine;
    if (!original) {
      if (!Object.keys(entries).length) continue;
      files['assets/blank.json'] = '{}\n';
      changes.push({ LogName: `Create ${asset}`, Action: 'Load', Target: asset, FromFile: 'assets/blank.json' });
    }
    const whole: JsonObject = {}, fields: JsonObject = {}, lists: JsonObject[] = [];
    for (const [key, value] of Object.entries(entries)) {
      const old = original?.[key];
      if (same(old, value)) continue;
      if (value === null) { if (old !== undefined) whole[key] = null; continue; }
      if (!isObj(old) || !isObj(value)) { whole[key] = dropNulls(value); continue; }
      const changed: JsonObject = {};
      for (const f of Object.keys(value)) {
        const a = old[f], b = value[f];
        if (same(a, b)) continue;
        // add to lists like shop stock one row at a time, so other mods' rows survive
        if (hasIds(a) && hasIds(b)) {
          const rows: JsonObject = {};
          for (const row of b) { const was = a.find(r => r.Id === row.Id); if (!same(was, row)) rows[row.Id as string] = dropNulls(row); }
          for (const row of a) if (!b.some(r => r.Id === row.Id)) rows[row.Id as string] = null;
          if (Object.keys(rows).length) lists.push({ LogName: `Edit ${asset} ${key} ${f}`, Action: 'EditData', Target: asset, ...(original ? late : {}), TargetField: [key, f], Entries: rows });
        } else changed[f] = b;
      }
      if (Object.keys(changed).length) fields[key] = changed;
    }
    const patch: JsonObject = { LogName: `Edit ${asset}`, Action: 'EditData', Target: asset, ...(original ? late : {}) };
    if (Object.keys(whole).length) patch.Entries = whole;
    if (Object.keys(fields).length) patch.Fields = fields;
    if (patch.Entries || patch.Fields) changes.push(patch);
    changes.push(...lists);
  }

  const code = needsCode(p); if (!changes.length && !code) warnings.push('Nothing has been changed yet, so this mod does nothing.');
  // --- other mods this one can't work without ---
  const text = JSON.stringify(changes) + Object.entries(files).map(([f, b]) => f.endsWith('.tmx') ? b as string : '').join() + JSON.stringify([p.placed ?? [], p.blueprints ?? [], p.rewards ?? {}]);
  for (const m of p.withMods ? src.mods ?? [] : []) if (new RegExp(`(?<![\\w.-])${m.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9.-])`, 'i').test(text)) needs.add(m.id);
  if (p.withMods && src.inGame) {
    const foreign = [...p.maps.filter(a => !isNewMap(a) && src.originalMap(a) && !src.inGame!('maps', a)), ...Object.keys(p.textures).filter(a => !p.textures[a].isNew && !src.inGame!('textures', a)), ...Object.keys(p.data).filter(a => src.originalData(a) && !src.inGame!('data', a))].filter(a => !(src.mods ?? []).some(m => a.toLowerCase().includes(m.id.toLowerCase())));
    if (foreign.length) warnings.push(`You changed ${foreign.length === 1 ? 'something that comes' : 'things that come'} from another mod: ${foreign.join(', ')}. Tell players to install that mod too.`);
    const over = [...p.maps.filter(a => !isNewMap(a) && src.modded?.('maps', a)), ...Object.keys(p.textures).filter(a => !p.textures[a].isNew && src.modded?.('textures', a))].filter(a => !foreign.includes(a)); if (over.length) warnings.push(`Your other mods change ${over.map(a => a.replace(/^Maps\//, '')).join(', ')} too, and you worked on top of that. Players without those mods will see only your part, so test it without them.`);
  }
  files['manifest.json'] = JSON.stringify({
    Name: p.name, Author: p.author, Version: p.version, Description: p.description, UniqueID: p.uniqueId, MinimumGameVersion: '1.6.14', UpdateKeys: p.nexus ? [`Nexus:${p.nexus}`] : [],
    ContentPackFor: { UniqueID: 'Pathoschild.ContentPatcher', MinimumVersion: '2.9.0' }, ...(code || needs.size ? { Dependencies: [...(code ? [{ UniqueID: `${p.uniqueId}.Code` }] : []), ...[...needs].map(id => ({ UniqueID: id }))] } : {}),
  }, null, 2) + '\n';
  files['content.json'] = JSON.stringify({ Format: '2.9.0', Changes: changes }, null, 2) + '\n'; Object.assign(files, language?.files);
  const rewards = questRewards(p), codeFiles: Record<string, string> = { ...language?.files };
  if (rewards.length) codeFiles['rewards.json'] = literal(JSON.stringify(rewards.map(([Quest, r]) => ({ Quest, Items: r.items.map(i => ({ Id: i.id, Count: i.count })), Person: r.person ?? null, Points: r.points ?? 0, Letter: r.letter ?? null })), null, 1)) + '\n';
  warnings.push(...check(p, src));
  return { files, warnings, changes: changes.length, codeFiles, needs: [...needs].map(id => src.mods!.find(m => m.id === id)!.name), ...(language ? { keyOf: language.keyOf } : {}) };
}

function usedSheets(doc: MapDoc, keep: (id: string) => boolean = () => false) {
  const used = new Set<string>();
  for (const l of doc.layers) { for (const c of l.cells) { const s = c && sheetOf(doc, c); if (s) used.add(s.id); } for (const a of Object.values(l.anim)) for (const f of a.frames) { const s = sheetOf(doc, f); if (s) used.add(s.id); } }
  return doc.sheets.filter(s => used.has(s.id) || keep(s.id));
}

/** Splits an edited original map into tiles to lay on top and tiles to take away. */
export function diffMap(old: MapDoc, now: MapDoc): { overlay: MapDoc | null; removed: JsonObject[]; /** Tiles from a picture that only this map can use. */ tiles: JsonObject[] } {
  const removed: JsonObject[] = [], tiles: JsonObject[] = [], layers: Layer[] = [];
  for (const l of now.layers) {
    const o = old.layers.find(x => x.id === l.id), out: Layer = { id: l.id, visible: true, cells: new Array(l.cells.length).fill(0), anim: {}, props: {} };
    let any = false;
    l.cells.forEach((c, i) => {
      if (c === (o?.cells[i] ?? 0) && same(l.anim[i], o?.anim[i]) && same(publicProps(l.props[i]), publicProps(o?.props[i])) && turnOf(l.props[i]) === turnOf(o?.props[i])) return;
      if (!c) { removed.push({ Layer: l.id, Position: { X: i % now.w, Y: Math.floor(i / now.w) }, Remove: 'true' }); return; }
      const s = sheetOf(now, c);
      if (s && isPrivate(s.image)) {
        const p = publicProps(l.props[i]); tiles.push({ Layer: l.id, Position: { X: i % now.w, Y: Math.floor(i / now.w) }, SetTilesheet: s.id, SetIndex: String(c - s.first), ...(Object.keys(p).length ? { SetProperties: { ...p } } : {}) }); return;
      }
      out.cells[i] = c; any = true;
      if (l.anim[i]) out.anim[i] = l.anim[i];
      if (l.props[i]) out.props[i] = { ...publicProps(l.props[i]), ...turned(turnOf(l.props[i])) };
    });
    if (any) layers.push(out);
  }
  if (!layers.length) return { overlay: null, removed, tiles };
  const overlay: MapDoc = { w: now.w, h: now.h, props: {}, sheets: now.sheets, layers };
  overlay.sheets = usedSheets(overlay);
  return { overlay, removed, tiles };
}

/** Finds redrawn 16x16 squares and joins neighbours into larger rectangles. */
export function changedAreas(old: Pixels, now: Pixels, cell = 16) {
  const cols = Math.ceil(now.width / cell), rows = Math.ceil(now.height / cell), dirty = new Uint8Array(cols * rows);
  for (let y = 0; y < now.height; y++) for (let x = 0; x < now.width; x++) {
    const i = (y * now.width + x) * 4, inside = x < old.width && y < old.height, j = (y * old.width + x) * 4;
    const a = now.data[i + 3], b = inside ? old.data[j + 3] : 0;
    if (a !== b || (a && (now.data[i] !== old.data[j] || now.data[i + 1] !== old.data[j + 1] || now.data[i + 2] !== old.data[j + 2]))) dirty[Math.floor(y / cell) * cols + Math.floor(x / cell)] = 1;
  }
  const out: { X: number; Y: number; Width: number; Height: number }[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    if (!dirty[y * cols + x]) continue;
    let w = 1, h = 1;
    while (x + w < cols && dirty[y * cols + x + w]) w++;
    grow: while (y + h < rows) { for (let k = 0; k < w; k++) if (!dirty[(y + h) * cols + x + k]) break grow; h++; }
    for (let a = 0; a < h; a++) dirty.fill(0, (y + a) * cols + x, (y + a) * cols + x + w);
    out.push({ X: x * cell, Y: y * cell, Width: Math.min(w * cell, now.width - x * cell), Height: Math.min(h * cell, now.height - y * cell) });
  }
  return out;
}

const plainName = (id: string) => id.replaceAll(`${MOD}_`, '').replaceAll(`${MOD}/`, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
/** Things this mod still uses after they were deleted from it. */
export function missing(p: Project, src: Pick<ExportSource, 'map'>): string[] {
  const have = new Set(Object.keys(p.areas).map(k => `${MOD}_${k}`)), gone = new Map<string, Set<string>>();
  for (const [a, e] of Object.entries(p.data)) for (const [k, v] of Object.entries(e)) if (v !== null) have.add(a.startsWith('Data/Events/') ? k.split('/')[0] : k);
  const pictures = new Set(Object.keys(p.textures).map(t => t.toLowerCase())), add = (id: string, where: string) => { gone.set(id, (gone.get(id) ?? new Set()).add(where)); };
  const look = (text: string, where: string) => { for (const [id] of text.matchAll(/\{\{ModId\}\}_[A-Za-z0-9_]+/g)) if (!have.has(id)) add(id, where); };
  // notes a mod makes for itself, which don't have to exist anywhere
  const own = /^(Id|CustomFields|ModData)$|Conditions?$|Tags?$/, flags = /^(mail|mailReceived|addMailReceived|removeMailReceived|addConversationTopic|removeConversationTopic|eventSeen|quickQuestion|question|action|message|end|playerControl) /i;
  const walk = (v: Json, where: string) => {
    if (typeof v === 'string') { const pic = v.replace(/\\/g, '/'); if (pic.startsWith(`Mods/${MOD}/`) && /^[\w/{}. -]+$/.test(pic)) { if (!pictures.has(pic.toLowerCase())) add(pic, where); } else look(v, where); }
    else if (Array.isArray(v)) for (const x of v) walk(x, where); else if (isObj(v)) for (const [k, x] of Object.entries(v)) if (!own.test(k)) walk(x, where);
  };
  for (const [a, e] of Object.entries(p.data)) for (const [k, v] of Object.entries(e)) {
    const where = `${plainName(a.replace(/^(Data|Characters)\//, '').replace(/\/.*/, ''))}: ${plainName((a.startsWith('Data/Events/') || a.startsWith('Characters/') ? a.split('/').pop()! + ' ' : '') + k.split('/')[0])}`;
    if (/^Data\/(Events|Festivals)\//.test(a) && typeof v === 'string') { for (const c of v.split('/')) if (!flags.test(c)) look(c, where); } else if (a !== 'Data/TriggerActions') walk(v, where);
  }
  for (const m of p.maps) { const d = src.map(m), where = plainName(p.areas[m.slice(`Maps/${MOD}_`.length)]?.displayName ?? m.slice(5)); for (const w of parseWarps(d.props.Warp)) look(w.to, `the exits of ${where}`); for (const l of d.layers) for (const t of Object.values(l.props)) for (const v of [t.Action, t.TouchAction]) if (v && /^(\w*Warp\w*|OpenShop) /.test(v)) look(v, `a tile in ${where}`); }
  for (const t of p.placed ?? []) { look(t.location, 'things you placed'); look(t.ref, 'things you placed'); }
  for (const [id, r] of Object.entries(p.rewards ?? {})) if (have.has(id) || !id.startsWith(MOD)) for (const x of [...r.items.map(i => i.id), r.person, r.letter]) if (x) look(x, `the reward for ${plainName(id)}`);
  const kinds: ArgType[] = ['item', 'person', 'place', 'monster', 'scene', 'letter', 'quest', 'shop', 'recipe'], cards = [...TRIGGERS, ...CHECKS, ...ACTIONS];
  for (const b of p.blueprints ?? []) if (b.on) for (const s of allSteps([b.when, ...b.only, ...b.steps]) as Step[]) for (const a of findCard(s.kind === 'if' ? String(s.args.check) : s.kind, cards)?.args ?? []) if (kinds.includes(a.type)) look(String(s.args[a.name] ?? ''), `the blueprint ${b.name}`);
  return [...gone].map(([id, at]) => { const l = [...at]; return `"${plainName(id.replace(/^Mods\//, ''))}" isn't in this mod any more, but it's still used in ${l.slice(0, 3).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}.`; });
}
/** Problems a player would hit in game. */
function check(p: Project, src: ExportSource): string[] {
  const out: string[] = [], reach = new Set<string>();
  for (const m of p.maps) {
    const d = src.map(m);
    if (isNewMap(m) && usedSheets(d).some(s => isPrivate(s.image))) out.push(`"${p.areas[m.slice(`Maps/${MOD}_`.length)]?.displayName ?? m}" uses pictures that belong to another mod, so the game can't show them. Replace those tiles.`);
    for (const w of parseWarps(d.props.Warp)) reach.add(w.to);
    for (const l of d.layers) for (const t of Object.values(l.props)) for (const v of [t.Action, t.TouchAction]) if (v && /Warp/.test(v)) for (const part of v.split(' ')) reach.add(part);
  }
  for (const b of p.blueprints ?? []) if (b.on) for (const w of new Set(problems(b))) out.push(`Blueprint "${b.name}": ${w}.`);
  for (const id of Object.keys(p.monsters ?? {})) if (p.data['Data/Monsters']?.[id] && !p.textures[`Characters/Monsters/${id}`]) out.push(`The enemy "${id.replace(`${MOD}_`, '')}" has no picture of its own, so it looks like the enemy it was made from.`);
  out.push(...missing(p, src));
  const copies = Object.entries(p.textures).filter(([, t]) => t.copied).map(([a]) => a.split('/').pop()!.replace(`${MOD}_`, ''));
  if (copies.length) out.push(`${copies.length === 1 ? 'This picture is' : 'These pictures are'} still the game's own art: ${copies.join(', ')}. Draw your own before you share the mod.`);
  for (const b of p.blueprints ?? []) if (b.on) for (const s of allSteps(b.steps)) if (s.kind === 'warp') reach.add(String(s.args.place));
  for (const [key, a] of Object.entries(p.areas)) {
    if (!reach.has(`${MOD}_${key}`)) out.push(`Nobody can reach "${a.displayName}" yet. Add an exit that leads to it.`);
    if (p.maps.includes(`Maps/${MOD}_${key}`) && !parseWarps(src.map(`Maps/${MOD}_${key}`).props.Warp).length) out.push(`"${a.displayName}" has no way out. Add an exit from it.`);
  }
  return out;
}
