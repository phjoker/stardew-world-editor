// Knows the installed game and its mods, and runs the game in a sealed-off copy of its settings for test plays and mod snapshots.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { write, root, cache, modCache } from './store.ts';
// @ts-expect-error plain JS module
import { findGame as find, gameVersion as version, compareVersions } from '../scripts/import.mjs';

export const findGame = find as () => { dlls: string; content: string } | null;
export const gameVersion = version as () => { version: string; build: number; stamp: string } | null;
const newer = compareVersions as (a: string, b: string) => number;
/** The oldest and newest game versions this editor's mods are made for. */
export const SUPPORTED = { min: '1.6.14', below: '1.7.0', smapi: '4.4.0', contentPatcher: '2.9.0' };
export const CONTENT_PATCHER = 'pathoschild.contentpatcher', HELPER = 'WorldEditor.Helper';

/** Reads the JSON people write by hand: comments, trailing commas and all. */
export function looseJson(s: string): unknown {
  s = s.replace(/^\uFEFF/, ''); try { return JSON.parse(s); } catch { /* clean it up below */ }
  let out = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { out += c; if (c === '\\') out += s[++i] ?? ''; else if (c === '"') quoted = false; }
    else if (c === '"') { quoted = true; out += c; }
    else if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; out += '\n'; }
    else if (c === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i + 2); i = e < 0 ? s.length : e + 1; }
    else if (c === ',' && /^(\s|\/\/[^\n]*|\/\*[^]*?\*\/)*[}\]]/.test(s.slice(i + 1, i + 2000))) continue;
    else out += c;
  }
  return JSON.parse(out);
}
export interface Mod { id: string; name: string; version: string; author: string; dir: string; for?: string; needs: string[] }
/** Every mod in a folder, found the way SMAPI does: folders starting with a dot are off, and a manifest ends the search. */
export function readMods(folder: string, depth = 4): Mod[] {
  const out: Mod[] = [], text = (v: unknown) => typeof v === 'string' ? v : '';
  const look = (dir: string, left: number) => {
    const m = path.join(dir, 'manifest.json');
    if (existsSync(m)) {
      try {
        const j = Object.fromEntries(Object.entries(looseJson(readFileSync(m, 'utf8')) as Record<string, unknown>).map(([k, v]) => [k.toLowerCase(), v])), low = (v: unknown) => Object.fromEntries(Object.entries(v ?? {}).map(([k, x]) => [k.toLowerCase(), x])) as Record<string, unknown>;
        const pack = text(low(j.contentpackfor).uniqueid), needs = (Array.isArray(j.dependencies) ? j.dependencies : []).map(low).filter(d => d.isrequired !== false && d.isrequired !== 'false').map(d => text(d.uniqueid)).filter(Boolean);
        if (text(j.uniqueid)) out.push({ id: text(j.uniqueid), name: text(j.name) || path.basename(dir), version: text(j.version), author: text(j.author), dir, ...(pack ? { for: pack } : {}), needs: pack ? [pack, ...needs] : needs });
      } catch { /* SMAPI would skip a mod with a broken manifest too */ }
      return;
    }
    if (left) for (const d of readdirSync(dir, { withFileTypes: true })) if (!d.name.startsWith('.') && (d.isDirectory() || (d.isSymbolicLink() && statSync(path.join(dir, d.name), { throwIfNoEntry: false })?.isDirectory()))) look(path.join(dir, d.name), left - 1);
  };
  if (existsSync(folder)) look(folder, depth);
  return out;
}
/** The game's own mods folders, whatever they have been renamed to. */
export function modFolders(): { path: string; name: string; mods: Mod[] }[] {
  const g = findGame(); if (!g) return [];
  return readdirSync(g.dlls).filter(d => /mods/i.test(d) && !d.startsWith('.') && statSync(path.join(g.dlls, d)).isDirectory()).map(name => ({ path: path.join(g.dlls, name), name, mods: readMods(path.join(g.dlls, name)) })).sort((a, b) => +(b.name === 'Mods') - +(a.name === 'Mods') || b.mods.length - a.mods.length);
}
const smapi = () => {
  const g = findGame(), f = g && path.join(g.dlls, 'StardewModdingAPI.dll'); if (!f || !existsSync(f)) return '';
  // the version is in the DLL's own details; the .deps.json beside it can be the game's
  const b = readFileSync(f), key = Buffer.from('ProductVersion\0', 'utf16le'), i = b.lastIndexOf(key); if (i < 0) return 'unknown';
  return /\d+\.\d+\.\d+/.exec(b.subarray(i + key.length, i + key.length + 60).toString('utf16le'))?.[0] ?? 'unknown';
};
const contentPatcher = () => modFolders().flatMap(f => f.mods).filter(m => m.id.toLowerCase() === CONTENT_PATCHER).sort((a, b) => newer(b.version, a.version))[0];
let dotnet: Promise<boolean> | null = null;
const hasDotnet = () => dotnet ??= new Promise(ok => execFile('dotnet', ['--list-sdks'], { timeout: 15_000 }, (e, out) => { if (e) dotnet = null; ok(!e && !!out.trim()); }));

export interface Snapshot { from: string; made: number; game: string; mods: { id: string; name: string; version: string; author: string }[]; skipped: { name: string; why: string }[]; stamp: string; stale: boolean }
const print = (mods: { id: string; version: string }[]) => mods.map(m => `${m.id}@${m.version}`).sort().join('|');
export function snapshot(): Snapshot | null {
  try {
    const s = JSON.parse(readFileSync(path.join(modCache, 'about.json'), 'utf8')) as Snapshot & { print: string }, now = readMods(s.from).filter(m => !skipped(m));
    return { from: s.from, made: s.made, game: s.game, mods: s.mods, skipped: s.skipped ?? [], stamp: s.stamp, stale: s.game !== gameVersion()?.stamp || (existsSync(s.from) && print(now) !== s.print) };
  } catch { return null; }
}
export async function status() {
  const g = gameVersion(), cp = contentPatcher(), s = smapi(), notes: string[] = [];
  if (!g) notes.push('Stardew Valley was not found, so mods can be edited but not played from here. Set STARDEW_PATH to the folder that contains it.');
  else if (g.version && newer(g.version, SUPPORTED.min) < 0) notes.push(`You have Stardew Valley ${g.version}. Mods made here need ${SUPPORTED.min} or newer.`);
  else if (g.version && newer(g.version, SUPPORTED.below) >= 0) notes.push(`Stardew Valley ${g.version} is newer than the versions this editor was tested with. Test your mod carefully.`);
  if (g && !s) notes.push('SMAPI is not installed. Players need it to use mods, and you need it for Play.'); else if (s && s !== 'unknown' && newer(s, SUPPORTED.smapi) < 0) notes.push(`SMAPI ${s} is too old for these mods. Update it to ${SUPPORTED.smapi} or newer.`);
  if (g && !cp) notes.push('Content Patcher is not in your mods folder. Players need it, and you need it for Play.'); else if (cp && newer(cp.version, SUPPORTED.contentPatcher) < 0) notes.push(`Content Patcher ${cp.version} is too old for these mods. Update it to ${SUPPORTED.contentPatcher} or newer.`);
  const net = await hasDotnet(); if (!net) notes.push('The .NET SDK is missing. It is needed to build blueprints, enemies and placed items, and for Play.');
  return { game: g && { version: g.version, build: g.build }, smapi: s, contentPatcher: cp?.version ?? '', dotnet: net, notes, canPlay: !!(g && s && cp && net), folders: modFolders().map(f => ({ path: f.path, name: f.name, mods: f.mods.map(m => ({ id: m.id, name: m.name, version: m.version })) })), snapshot: snapshot(), run: runState() };
}

// --- running the game ---
const playDir = path.join(root, '.cache/play');
/** SMAPI's own backup mod writes into the game folder, so it never runs here. */
const skipped = (m: Mod) => ['smapi.savebackup', HELPER.toLowerCase()].includes(m.id.toLowerCase());
interface Run { mode: 'play' | 'snapshot'; project?: string; child: ChildProcess | null; log: string[]; problems: string[]; state: 'starting' | 'ready' | 'ended' | 'failed'; error?: string; from?: string; mods?: Mod[]; packs: string[]; ids: string[]; started: number; stopped?: boolean; code?: string; skipped: { name: string; why: string }[] }
let run: Run | null = null;
const alive = () => !!run && (run.state === 'starting' || run.state === 'ready');
export function runState() {
  if (!run) return null; let progress = '';
  if (run.mode === 'snapshot' && run.state !== 'ended') try { const [a, b] = readFileSync(path.join(playDir, 'out/progress.txt'), 'utf8').split(' ').map(Number); progress = b ? `${Math.round(a / b * 100)}%` : ''; } catch { /* not started reading yet */ }
  return { mode: run.mode, project: run.project, state: run.state, error: run.error, problems: run.problems.slice(-40), skipped: run.skipped, log: run.log.slice(-200), progress };
}
export function stop() { if (!run || !alive()) return; const r = run; r.stopped = true; r.child?.kill(); setTimeout(() => { if (r.state === 'starting' || r.state === 'ready') r.child?.kill('SIGKILL'); }, 4000).unref(); } // only ever this game, not one started since

const copy = (from: string, to: string) => cp(from, to, { recursive: true, dereference: true, mode: constants.COPYFILE_FICLONE });
/** Builds the helper mod once for each version of the game and of the helper itself. */
async function helper(dlls: string): Promise<string> {
  const files = ['runtime/helper/Helper.cs', 'runtime/helper/Helper.csproj', 'importer/Dump.cs'].map(f => path.join(root, f)), id = createHash('sha256').update(files.map(f => readFileSync(f, 'utf8')).join() + gameVersion()?.stamp + smapi()).digest('hex').slice(0, 16), dir = path.join(root, '.cache/helper', id), dll = path.join(dir, 'WorldEditorHelper.dll');
  if (existsSync(dll)) return dll;
  rmSync(path.join(root, '.cache/helper'), { recursive: true, force: true }); const work = path.join(root, '.cache/helper/work'); mkdirSync(work, { recursive: true });
  for (const f of files) copyFileSync(f, path.join(work, path.basename(f)));
  write(path.join(work, 'Helper.csproj'), readFileSync(files[1], 'utf8').replace(/ *<Compile Include="[^"]*Dump\.cs" \/>\n/, ''));
  await new Promise<void>((ok, no) => execFile('dotnet', ['build', 'Helper.csproj', '-c', 'Release', '-v', 'q', '-nologo', '-o', path.join(work, 'out'), `-p:GameDlls=${dlls}`], { cwd: work, timeout: 180_000, maxBuffer: 1e7 }, (e, out, err) => e ? no(new Error(`The test helper could not be built. ${(out + err).split('\n').filter(l => /error/.test(l)).slice(0, 3).join(' ') || e.message}`)) : ok()));
  mkdirSync(dir, { recursive: true }); copyFileSync(path.join(work, 'out/WorldEditorHelper.dll'), dll); rmSync(work, { recursive: true, force: true }); return dll;
}
const HEAD = /^\[\d\d:\d\d:\d\d (\w+)\s+([^\]]+)\] ?(.*)$/;
export interface PlayOptions { place?: string; x?: number; y?: number; scene?: string; season?: string; day?: number; time?: number; items?: string[]; folder?: string }

/** Starts the game with copies of the mods it needs, its own saves and its own settings. */
async function launch(r: Run, folder: string | undefined, env: Record<string, string>, place: (mods: string) => Promise<void>) {
  const g = findGame(); if (!g) throw new Error('Stardew Valley was not found.'); const exe = path.join(g.dlls, process.platform === 'win32' ? 'StardewModdingAPI.exe' : 'StardewModdingAPI'); if (!existsSync(exe)) throw new Error('SMAPI is not installed, so the game cannot be started with mods.');
  const dll = await helper(g.dlls), mods = path.join(playDir, 'Mods'); if (r.stopped) throw new Error('Stopped.');
  await rm(playDir, { recursive: true, force: true, maxRetries: 3 }); for (const d of ['Mods', 'config', 'data', 'out']) mkdirSync(path.join(playDir, d), { recursive: true });
  const newest = contentPatcher(), old = (m: Mod) => r.mode === 'play' && m.id.toLowerCase() === CONTENT_PATCHER && !!newest && newer(m.version, SUPPORTED.contentPatcher) < 0 && newer(newest.version, m.version) > 0; // one from an old folder would stop this mod from loading
  const all = folder ? readMods(folder) : [], theirs = all.filter(m => !skipped(m) && !r.ids.includes(m.id.toLowerCase()) && !old(m));
  // a big collection takes a while to copy, and the editor has to keep answering meanwhile
  for (const [i, m] of theirs.entries()) { await copy(m.dir, path.join(mods, `${String(i).padStart(3, '0')} ${path.basename(m.dir).replace(/^\.+/, '')}`)); if (r.stopped) throw new Error('Stopped.'); }
  if (!theirs.some(m => m.id.toLowerCase() === CONTENT_PATCHER)) { if (newest) await copy(newest.dir, path.join(mods, 'ContentPatcher')); else if (r.mode === 'play') throw new Error('Content Patcher is not in your mods folder. Add it, then try again.'); }
  await place(mods); r.mods = theirs;
  write(path.join(mods, 'SMAPI-config.json'), JSON.stringify({ CheckForUpdates: false })); // no list of anyone's mods is sent anywhere, and the game starts sooner
  write(path.join(mods, 'WorldEditorHelper/manifest.json'), JSON.stringify({ Name: 'Stardew World Editor helper', Author: 'Stardew World Editor', Version: '1.0.0', Description: 'Only used in games the editor starts.', UniqueID: HELPER, EntryDll: 'WorldEditorHelper.dll' }));
  copyFileSync(dll, path.join(mods, 'WorldEditorHelper/WorldEditorHelper.dll'));
  const vars = Object.fromEntries(Object.entries({ HOME: playDir, GAME: cache, OUT: path.join(playDir, 'out'), ...env }).map(([k, v]) => [`WORLD_EDITOR_${k}`, v]));
  const child = r.child = spawn(exe, ['--mods-path', mods], { cwd: g.dlls, env: { ...process.env, XDG_CONFIG_HOME: path.join(playDir, 'config'), XDG_DATA_HOME: path.join(playDir, 'data'), ...vars }, stdio: ['pipe', 'pipe', 'pipe'] });
  let rest = ''; const take = (d: Buffer) => {
    const lines = (rest + d.toString()).split('\n'); rest = lines.pop()!;
    for (const raw of lines) {
      const l = raw.replace(/\x1b\[[\d;]*m/g, '').trimEnd(), m = HEAD.exec(l); r.log.push(l.slice(0, 500)); if (r.log.length > 1000) r.log.splice(0, 300);
      if (m && /^(WARN|ERROR|ALERT|FATAL)$/.test(m[1]) && !/without Steam|update-check|new version|newer version|You can update/i.test(m[3])) r.problems.push(`${m[2].trim()}: ${m[3]}`.slice(0, 500));
      const skip = /^\[(?:\d\d:\d\d:\d\d \w+ +)?SMAPI\]\s+- (.+?) because (.+)$/.exec(l); if (skip && r.state === 'starting') r.skipped.push({ name: skip[1], why: skip[2].replace(/\s*Please check for a .*$/, '').slice(0, 300) });
      if (l.includes('Your test farm is ready.')) r.state = 'ready';
      if (/Press any key to exit/.test(l)) child.kill(); // SMAPI waits for a key when the game crashes
    }
  };
  child.stdout!.on('data', take); child.stderr!.on('data', take); child.stdin!.on('error', () => {});
  child.on('error', e => { r.state = 'failed'; r.error = `The game could not start: ${e.message}`; });
}
const begin = (r: Omit<Run, 'child' | 'log' | 'problems' | 'state' | 'started' | 'skipped'>): Run => { if (alive()) throw new Error(run!.mode === 'play' ? 'The game is already running. Stop it first.' : 'Your mods are still being read. Wait for that to finish.'); return run = { ...r, child: null, log: [], problems: [], skipped: [], state: 'starting', started: Date.now() }; };

/** Starts a test farm with a freshly made mod in it. */
export async function play(project: string, uid: string, made: { dir: string; packs: string[]; code: string }, o: PlayOptions) {
  if (o.folder && !modFolders().some(f => f.path === o.folder)) throw new Error("That is not one of the game's mod folders.");
  const r = begin({ mode: 'play', project, packs: made.packs, ids: [uid.toLowerCase(), `${uid}.code`.toLowerCase()], code: made.code });
  try {
    await launch(r, o.folder, { MODE: 'play', PLACE: o.place ?? '', X: String(o.x ?? 10), Y: String(o.y ?? 10), SCENE: o.scene ?? '', SEASON: o.season ?? '', DAY: String(o.day ?? 1), TIME: String(o.time ?? 900), ITEMS: (o.items ?? []).slice(0, 30).join('|') }, async mods => { for (const p of made.packs) await copy(path.join(made.dir, p), path.join(mods, p)); });
    r.child!.on('close', code => { r.state = r.state === 'ready' || r.stopped ? 'ended' : 'failed'; if (r.state === 'failed') r.error ??= `The game closed before the farm was ready (${code}).`; });
  } catch (e) { r.state = 'failed'; r.error = (e as Error).message; throw e; }
}
/** Puts new changes into the game while it runs. Code can't be swapped, so changes to blueprints need a restart. */
export async function refresh(project: string, uid: string, made: { dir: string; packs: string[]; code: string }) {
  if (!run || run.mode !== 'play' || run.project !== project || run.state !== 'ready') throw new Error('The game is not running with this mod.');
  const pack = made.packs.find(p => p.startsWith('[CP]')); if (pack) { const to = path.join(playDir, 'Mods', pack); if (!run.packs.includes(pack)) throw new Error('Stop the game and press Play again to load this change.'); rmSync(to, { recursive: true, force: true }); await copy(path.join(made.dir, pack), to); run.child!.stdin!.write(`patch reload ${uid}\n`); }
  return { restart: made.code !== run.code };
}
/** Runs the game once with the mods in a folder and keeps what they changed, so the editor can show it. */
export async function readModdedGame(folder: string) {
  if (!modFolders().some(f => f.path === folder)) throw new Error("That is not one of the game's mod folders.");
  const r = begin({ mode: 'snapshot', from: folder, packs: [], ids: [] });
  try { await launch(r, folder, { MODE: 'snapshot' }, async () => {}); } catch (e) { r.state = 'failed'; r.error = (e as Error).message; throw e; }
  const out = path.join(playDir, 'out'), limit = setTimeout(() => { r.error = 'Reading your mods took too long, so it was stopped.'; stop(); }, 15 * 60_000);
  r.child!.on('close', () => {
    clearTimeout(limit);
    try {
      if (r.stopped) throw new Error(r.error ?? 'Stopped before it finished.');
      const failed = path.join(playDir, 'failed.txt'), index = path.join(out, 'index.json'); if (!existsSync(index)) throw new Error(existsSync(failed) ? readFileSync(failed, 'utf8') : 'The game closed before your mods were read. The problems below may say why.');
      // only what the game really loaded, not everything in the folder
      const loaded = new Set((JSON.parse(readFileSync(index, 'utf8')).mods as { id: string }[]).map(m => m.id.toLowerCase())), mods = r.mods!, about = { from: folder, made: Date.now(), game: gameVersion()!.stamp, print: print(mods), mods: mods.filter(m => loaded.has(m.id.toLowerCase())).map(({ id, name, version, author }) => ({ id, name, version, author })), skipped: r.skipped, stamp: `m${createHash('sha256').update(readFileSync(index)).update(String(Date.now())).digest('hex').slice(0, 12)}` };
      write(path.join(out, 'about.json'), JSON.stringify(about)); rmSync(path.join(out, 'progress.txt'), { force: true });
      rmSync(modCache, { recursive: true, force: true }); renameSync(out, modCache); r.state = 'ended';
    } catch (e) { r.state = 'failed'; r.error = (e as Error).message; }
  });
}
process.on('exit', () => { if (alive()) run!.child?.kill(); });
