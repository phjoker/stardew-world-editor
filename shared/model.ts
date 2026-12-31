// The editor's own file formats, shared by the browser UI, the local server and the exporter.

export type Props = Record<string, string>;
export interface Sheet { id: string; image: string; first: number; columns: number; count: number; props: Record<string, Props> }
export interface Anim { interval: number; frames: number[] }
/** `cells` holds 0 for empty, otherwise the sheet's `first` + the tile's index. `anim`/`props` are keyed by y * w + x. */
export interface Layer { id: string; visible: boolean; cells: number[]; anim: Record<string, Anim>; props: Record<string, Props> }
export interface MapDoc { w: number; h: number; props: Props; sheets: Sheet[]; layers: Layer[] }

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type JsonObject = { [k: string]: Json };

export interface Project {
  id: string; name: string; author: string; version: string; description: string; uniqueId: string;
  /** New places. `key` is the part after "{{ModId}}_". */
  areas: Record<string, { displayName: string }>;
  /** Asset names of every map saved in this project (changed originals and new areas). */
  maps: string[];
  /** Textures saved in this project. `isNew` means the game has no texture with that name. */
  textures: Record<string, { w: number; h: number; isNew: boolean; /** Still the game's own picture, not yet redrawn. */ copied?: boolean }>;
  /** Changed or added entries, stored whole and compared with the original on export. null = removed. */
  data: Record<string, Record<string, Json>>;
  stamps: Stamp[];
  /** Items and enemies put on maps by hand. */
  placed?: Placed[];
  /** New enemies, each with the original enemy whose behaviour it borrows. */
  monsters?: Record<string, string>;
  blueprints?: Blueprint[];
  /** Came from a file and has C# in it that nobody here has agreed to run yet. */
  unchecked?: boolean;
  /** Unique IDs this mod had before, so folders made under them are still known to be ours. */
  formerIds?: string[];
  /** Page number on Nexus Mods, so players hear about updates. */
  nexus?: string;
  /** Goes up by one with every save, so two open tabs can't overwrite each other. */
  rev?: number;
  /** Which copy of the game's files the changes were made on. */
  base?: string;
  /** Built on top of the user's other mods, and not only on the game. */
  withMods?: boolean;
  /** Ground that joins itself up, made from the user's own pictures. */
  terrains?: OwnTerrain[];
  /** Rewards the game's quest list has no room for, by quest ID. */
  rewards?: Record<string, QuestReward>;
  /** Text in other languages: language, then original text, then translated text. */
  translations?: Record<string, Record<string, string>>;
}
/** A 4 by 4 block of tiles on one of the mod's pictures. Its first tile is at column x, row y. */
export interface OwnTerrain { id: string; name: string; image: string; x: number; y: number; solid?: boolean }
export interface QuestReward { items: { id: string; count: number }[]; person?: string; points?: number; letter?: string }
export interface Placed { id: string; location: string; x: number; y: number; kind: 'item' | 'monster'; ref: string; mode: 'pickup' | 'fixed' | 'chest' | 'daily' | 'once'; count: number }
export type Args = Record<string, string | number | boolean>;
/** One card in a blueprint. `yes` and `no` hold the cards that follow a question or a check. */
export interface Step { id: string; kind: string; args: Args; yes?: Step[]; no?: Step[] }
export interface Blueprint { id: string; name: string; on: boolean; when: Step; only: Step[]; steps: Step[] }

export interface StampCell { img: string; idx: number; anim?: { interval: number; frames: { img: string; idx: number }[] }; props?: Props }
/** `fixed` keeps a one-layer piece on its own layer. Without it, such a piece goes on the layer being painted. */
export interface Stamp { name: string; w: number; h: number; fixed?: boolean; layers: { id: string; cells: (StampCell | null)[] }[] }

/** Stands in for the mod's unique ID everywhere inside a project; Content Patcher understands it too. */
export const MOD = '{{ModId}}';

export const isNewMap = (asset: string) => asset.startsWith(`Maps/${MOD}_`);
export const norm = (s: string) => s.replace(/\\/g, '/');

export interface Warp { x: number; y: number; to: string; tx: number; ty: number }
export function parseWarps(text: string | undefined): Warp[] {
  const p = (text ?? '').trim().split(/\s+/), out: Warp[] = [];
  for (let i = 0; i + 4 < p.length; i += 5) out.push({ x: +p[i], y: +p[i + 1], to: p[i + 2], tx: +p[i + 3], ty: +p[i + 4] });
  return out;
}
export const formatWarp = (w: Warp) => `${w.x} ${w.y} ${w.to} ${w.tx} ${w.ty}`;
export const formatWarps = (w: Warp[]) => w.map(formatWarp).join(' ');

export function sheetOf(doc: MapDoc, gid: number): Sheet | undefined {
  for (const s of doc.sheets) if (gid >= s.first && gid < s.first + s.count) return s;
}

/** How the game notes that a tile is mirrored or turned: rotation and flip, for every mix of Tiled's marks (1 mirrored, 2 upside down, 4 turned on its corner). */
const TURNS = ['0 0', '0 1', '0 2', '180 0', '90 2', '90 0', '-90 0', '-90 2'];
export const turnOf = (p: Props | undefined) => p && ('@Rotation' in p || '@Flip' in p) ? Math.max(0, TURNS.indexOf(`${p['@Rotation'] ?? 0} ${p['@Flip'] ?? 0}`)) : 0;
export const turned = (turn: number): Props => { const [r, f] = TURNS[turn].split(' '); return turn ? { '@Rotation': r, '@Flip': f } : {}; };
/** The same notes for a new tile in that spot, which starts out straight. */
export const straight = ({ '@Rotation': _r, '@Flip': _f, ...rest }: Props): Props => rest;

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every(k => same(x[k], y[k]));
}

/** Some tables are lists whose entries carry their own ID. Everything here looks entries up by name, so those become the same shape as the rest. */
export const byId = (v: unknown): Record<string, Json> => Array.isArray(v) && v.every(x => x && typeof x === 'object' && typeof x.Id === 'string') ? Object.fromEntries(v.map(x => [x.Id, x])) : v as Record<string, Json>;
export const slug = (s: string) => s.normalize('NFKD').replace(/[\p{M}'’]/gu, '').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('');
