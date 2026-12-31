// The editor's local server. It listens only on this computer.
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { exportProject } from '../shared/exporter.ts';
import type { Project } from '../shared/model.ts';
import { MOD } from '../shared/model.ts';
import { hasOwnCode, needsCode } from '../shared/blueprints.ts';
import { appHandler } from './app.ts';
import { NOTICE, buildCode, sources } from './build.ts';
import { modFolders, play, readModdedGame, refresh, runState, status, stop, type PlayOptions } from './game.ts';
import { Conflict, backup, binProject, cache, checkFree, checkMap, checkPng, checkProject, checkRev, duplicate, exportSource, importProject, libFile, libOf, listBackups, listProjects, loadProject, mapFile, newProject, openProject, parse, projectDir, projectFiles, removeMod, removeOld, restore, saveProject, sharers, sheetLibrary, stampOf, textureFile, write, writeMod, type Lib } from './store.ts';
import { forTiled } from './tiled.ts';
import { unzip, zip } from './zip.ts';
// @ts-expect-error plain JS module
import { cacheIsCurrent, runImport } from '../scripts/import.mjs';

const port = Number(process.env.PORT ?? 5190), dev = process.argv.includes('--dev');
if (!Number.isInteger(port) || port < 1 || port > 65534) { console.error('PORT must be a number between 1 and 65534.'); process.exit(1); }
if (!cacheIsCurrent()) {
  const first = !existsSync(path.join(cache, 'index.json')); console.log(first ? 'First run: reading your copy of Stardew Valley…' : 'Stardew Valley has been updated. Reading it again…');
  try { runImport(); } catch (e) { console.error((e as Error).message); if (first) process.exit(1); console.error('Carrying on with the copy from before.'); }
}
const app = await appHandler(dev, port);

const types: Record<string, string> = { '.zip': 'application/zip', '.json': 'application/json', '.png': 'image/png', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const KEEP = 'private, max-age=31536000, immutable';
/** The page may only load its own code and talk to this server. Vite's live mode needs its own scripts and socket. */
const HEADERS: Record<string, string> = {
  'content-security-policy': `default-src 'none'; script-src 'self'${dev ? " 'unsafe-inline'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'${dev ? ` ws://localhost:${port + 1}` : ''}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin',
};
class Problem extends Error { code: number; constructor(code: number, text: string) { super(text); this.code = code; } }

async function readBody(req: http.IncomingMessage, most: number) {
  if (Number(req.headers['content-length'] ?? 0) > most) throw new Problem(413, 'That is too large.');
  const parts: Buffer[] = []; let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) { size += c.length; if (size > most) throw new Problem(413, 'That is too large.'); parts.push(c); }
  return Buffer.concat(parts);
}
async function readJson<T>(req: http.IncomingMessage, most = 64e6): Promise<T> {
  const b = (await readBody(req, most)).toString('utf8'); let v: unknown; try { v = parse(b || '{}'); } catch { throw new Problem(400, 'The request was not understood.'); }
  if (!v || typeof v !== 'object') throw new Problem(400, 'The request was not understood.'); return v as T;
}

const fileName = (s: string) => s.replace(/[\/\\:*?"<>|\0-\x1f]/g, '').replace(/^\.+/, '').replace(/[. ]+$/, '').trim().slice(0, 100) || 'My mod';
const zipFile = (p: Project) => path.join(projectDir(p.id), 'export', `${fileName(`${p.name} ${p.version}`)}.zip`);
/** One build at a time, so two requests never write to the same folder. */
let building: Promise<unknown> = Promise.resolve();
const queue = <T>(work: () => Promise<T>) => { const next = building.catch(() => {}).then(work); building = next; return next; };
/** C# can do anything on a computer, so code that came in a file is only built once the user has agreed to it. */
function checkCode(p: Project) { if (p.unchecked && hasOwnCode(p)) throw new Problem(403, 'This mod came from a file and has its own C# in it, which could do anything on your computer. Read it under Blueprints, then allow it at the top of the window.'); }
/** Turns a project into finished mod folders, in its own export folder or one of the game's. */
async function make(p: Project, target?: string) {
  checkCode(p); const r = exportProject(p, exportSource(p)), code = needsCode(p) ? await buildCode(p, r.keyOf) : null, out = path.join(projectDir(p.id), 'export'), name = fileName(p.name), base = target ?? out, ids = [p.uniqueId, ...p.formerIds ?? []], both = [...ids, ...ids.map(i => `${i}.Code`)];
  const mods = [{ name: `[CP] ${name}`, files: r.changes || !code ? r.files : null }, { name: `[SMAPI] ${name}`, files: code && { ...code, ...r.codeFiles } }], packed: Record<string, string | Uint8Array> = {};
  // with only blueprints in it, there is nothing for Content Patcher to do
  for (const m of mods) if (m.files) checkFree(path.join(base, m.name), both); removeOld(base, mods.map(m => m.name), both);
  for (const m of mods) { const dir = path.join(base, m.name); if (!m.files) { removeMod(dir, ...both); continue; } writeMod(dir, both, m.files); for (const [f, body] of Object.entries(m.files)) packed[`${name}/${m.name}/${f}`] = body; }
  write(zipFile(p), zip(packed)); const twins = sharers(p); if (twins.length) r.warnings.push(`${twins.map(n => `"${n}"`).join(' and ')} ${twins.length > 1 ? 'have' : 'has'} the same unique ID as this mod, and the game loads only one of them. Give one a new ID under Mod details.`);
  return { dir: base, mods: mods.filter(m => m.files).map(m => m.name), files: Object.keys(packed), warnings: r.warnings, content: r.files['content.json'] as string, zip: path.basename(zipFile(p)), needs: ['SMAPI', ...(mods[0].files ? ['Content Patcher'] : []), ...r.needs], code: code ? sources(p, r.keyOf) : null, notice: code ? NOTICE : null };
}
const forPlay = (m: Awaited<ReturnType<typeof make>>) => ({ dir: m.dir, packs: m.mods, code: m.code ? m.code['Blueprints.cs'] + m.code['Enemies.cs'] : '' });

type Route = (req: http.IncomingMessage, p: string[], url: URL) => unknown;
const lib = (url: URL): Lib => url.searchParams.get('lib') === 'mods' && stampOf('mods') ? 'mods' : 'game';
const routes: Record<string, Route> = {
  'GET status': () => status(),
  'GET sheets': (_r, _p, url) => sheetLibrary(lib(url)),
  'GET run': () => runState(),
  'POST game/read': async req => { await readModdedGame((await readJson<{ folder: string }>(req, 1e4)).folder); return { ok: true }; },
  'POST game/stop': () => { stop(); return { ok: true }; },
  'GET projects': () => listProjects(),
  'POST projects': async req => { const b = await readJson<{ name?: string; author?: string }>(req, 1e4); return newProject(String(b.name ?? ''), String(b.author ?? '')); },
  'POST projects/import': async req => importProject(unzip(await readBody(req, 200e6))),
  'GET projects/:id': (_r, [id]) => { const o = openProject(id); return { ...o, lib: libOf(o.project) === 'mods' && stampOf('mods') ? 'mods' : 'game', stamp: stampOf(libOf(o.project)) || stampOf('game') }; },
  'PUT projects/:id': async (req, [id]) => { const p = checkProject(await readJson(req)); if (p.id !== id) throw new Problem(400, 'Wrong mod.'); loadProject(id); return { rev: saveProject(p) }; },
  'DELETE projects/:id': (_r, [id]) => { if (!existsSync(projectDir(id))) throw new Problem(404, 'That mod no longer exists.'); binProject(id); return { ok: true }; },
  'POST projects/:id/duplicate': (_r, [id]) => duplicate(id),
  'POST projects/:id/library': async (req, [id]) => { const { withMods } = await readJson<{ withMods: boolean }>(req, 1e4), p = loadProject(id); if (withMods && !stampOf('mods')) throw new Error('Read your mods first.'); backup(id); const before = !!p.withMods; saveProject({ ...p, withMods: !!withMods });
    try { return openProject(id); } catch (e) { saveProject({ ...loadProject(id), withMods: before }); throw e; } },
  'GET projects/:id/backups': (_r, [id]) => listBackups(id),
  'POST projects/:id/backups': (_r, [id]) => { backup(id); return listBackups(id); },
  'POST projects/:id/restore': async (req, [id]) => { restore(id, String((await readJson<{ backup: string }>(req, 1e4)).backup)); return { ok: true }; },
  'PUT projects/:id/maps/:asset': async (req, [id, asset], url) => { checkRev(id, url.searchParams.get('rev')); const d = checkMap(await readJson(req)); write(mapFile(id, asset), JSON.stringify(d)); return { ok: true }; },
  'PUT projects/:id/textures/:asset': async (req, [id, asset], url) => { checkRev(id, url.searchParams.get('rev')); const b = await readBody(req, 64e6); checkPng(b); write(textureFile(id, asset), b); return { ok: true }; },
  'POST projects/:id/build': async (_r, [id]) => { const p = loadProject(id); checkCode(p); await queue(() => buildCode(p)); return { ok: true }; },
  'GET projects/:id/targets': () => modFolders().map(f => f.path),
  'POST projects/:id/export': async (req, [id]) => { const { target } = await readJson<{ target?: string }>(req, 1e4); if (target && !modFolders().some(f => f.path === target)) throw new Error("That is not one of the game's mod folders."); return queue(() => make(loadProject(id), target)); },
  'POST projects/:id/play': async (req, [id]) => { const p = loadProject(id), o = parse<PlayOptions>(JSON.stringify(await readJson(req, 1e5)).replaceAll(MOD, p.uniqueId)); return queue(async () => { const m = await make(p); await play(id, p.uniqueId, forPlay(m), o); return { warnings: m.warnings }; }); },
  'POST projects/:id/refresh': async (_r, [id]) => { const p = loadProject(id); return queue(async () => refresh(id, p.uniqueId, forPlay(await make(p)))); },
};
const table = Object.entries(routes).map(([k, run]) => { const [method, p] = k.split(' '); return { method, parts: p.split('/'), run }; });
function route(method: string, parts: string[]) {
  let known = false;
  for (const r of table) { if (r.parts.length !== parts.length || !r.parts.every((p, i) => p.startsWith(':') ? parts[i] !== '' : p === parts[i])) continue; known = true; if (r.method === method) return { run: r.run, args: parts.filter((_, i) => r.parts[i].startsWith(':')) }; }
  throw new Problem(known ? 405 : 404, 'Unknown request');
}

/** Says what a disk problem means for the person using the editor. */
function inWords(e: Error & { code?: unknown; path?: string }) {
  const f = e.path ? `"${path.basename(e.path)}"` : 'a file';
  if (/^(EBUSY|EPERM|EACCES)$/.test(String(e.code))) return `The editor wasn't allowed to change ${f}. If the game or another program is using it, close that and try again.`;
  return e.code === 'ENOSPC' ? 'The disk is full, so that could not be saved. Make some room and try again.' : e.message;
}
const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]), origins = new Set([...hosts].map(h => `http://${h}`));
const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
  const send = (code: number, body: unknown) => { if (res.headersSent) { res.end(); return; } res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  const file = (f: string, keep = 'no-store') => {
    const s = f ? statSync(f, { throwIfNoEntry: false }) : undefined; if (!s?.isFile()) return send(404, { error: 'Not found' });
    const tag = `"${s.size.toString(36)}-${s.mtimeMs.toString(36)}"`; if (keep === 'no-cache' && req.headers['if-none-match'] === tag) { res.writeHead(304, { etag: tag, 'cache-control': keep }); res.end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream', 'content-length': s.size, 'cache-control': keep, ...(keep === 'no-cache' ? { etag: tag } : {}) });
    if (req.method === 'HEAD') { res.end(); return; } createReadStream(f).on('error', () => res.destroy()).pipe(res);
  };
  try {
    // other websites open in the browser must not be able to reach this server
    if (!hosts.has(req.headers.host ?? '')) return send(403, { error: 'Forbidden' });
    const method = req.method ?? 'GET', read = method === 'GET' || method === 'HEAD', site = req.headers['sec-fetch-site'];
    if (!read && req.headers.origin && !origins.has(req.headers.origin)) return send(403, { error: 'Forbidden' });
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`), area = url.pathname.split('/')[1];
    if ((area === 'api' || area === 'lib' || !read) && site && site !== 'same-origin' && site !== 'none') return send(403, { error: 'Forbidden' });
    if (area === 'api') {
      const parts = url.pathname.slice(5).split('/').map(decodeURIComponent), [kind, id, what, asset] = parts;
      if (read && kind === 'projects' && parts.length === 4 && what === 'maps') return file(mapFile(id, asset));
      if (read && kind === 'projects' && parts.length === 4 && what === 'textures') return file(textureFile(id, asset));
      const download = (name: string) => res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
      if (read && kind === 'projects' && what === 'zip') { const f = zipFile(loadProject(id)); if (existsSync(f)) download(path.basename(f)); return file(f); }
      if (read && kind === 'projects' && what === 'copy') { const body = zip(projectFiles(id)); download(`${fileName(loadProject(id).name)} (editor copy).zip`); res.writeHead(200, { 'content-type': types['.zip'], 'content-length': body.length, 'cache-control': 'no-store' }); return void res.end(body); }
      if (read && kind === 'projects' && what === 'tiled' && parts.length === 4) { const { name, files } = forTiled(loadProject(id), asset), body = zip(files); download(`${name} for Tiled.zip`); res.writeHead(200, { 'content-type': types['.zip'], 'content-length': body.length, 'cache-control': 'no-store' }); return void res.end(body); }
      const r = route(method, parts); return send(200, await r.run(req, r.args, url));
    }
    if (area === 'lib' && read) { const [, , l, stamp, ...rest] = url.pathname.split('/'), which: Lib = l === 'mods' ? 'mods' : 'game'; return file(libFile(which, rest.map(decodeURIComponent).join('/')), stampOf(which) === stamp ? KEEP : 'no-store'); }
    if (!read) return send(405, { error: 'Unknown request' });
    app(req, res, file, url);
  } catch (e) {
    const x = e as Error & { code?: unknown }; send(x instanceof Conflict ? 409 : x instanceof Problem ? x.code : 400, { error: inWords(x) });
    if (!req.complete) { res.once('finish', () => req.destroy()); }
  }
});
server.on('error', (e: NodeJS.ErrnoException) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. The editor may already be open at http://localhost:${port}. To use another port, start it with PORT=${port + 10}.` : e.message); process.exit(1); });
server.listen(port, '127.0.0.1', () => console.log(`Stardew World Editor is running: http://localhost:${port}`));
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => { stop(); server.close(); server.closeAllConnections(); setTimeout(() => process.exit(0), 300); });
