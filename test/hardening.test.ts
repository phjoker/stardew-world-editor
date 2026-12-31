// Things that once went wrong, or that a careless or hostile file could make go wrong.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { ACTIONS, CHECKS, TRIGGERS, hasOwnCode, newStep, problems, toCSharp } from '../shared/blueprints.ts';
import { exportProject, missing, type ExportSource } from '../shared/exporter.ts';
import { festivalScene, festivalSetup } from '../shared/festivals.ts';
import type { Blueprint, JsonObject, MapDoc, Project, Step } from '../shared/model.ts';
import { MOD } from '../shared/model.ts';
import { unzip, zip } from '../server/zip.ts';
import { stampEdits } from '../src/mapengine.ts';

const noGame = { skip: !existsSync(path.join(import.meta.dirname, '../.cache/game/index.json')) };
const tmp = mkdtempSync(path.join(os.tmpdir(), 'editor-test-')); process.env.PROJECTS_DIR = path.join(tmp, 'projects'); after(() => rmSync(tmp, { recursive: true, force: true }));
const store = await import('../server/store.ts');
const project = (p: Partial<Project> = {}): Project => ({ id: 'x', name: 'X', author: 'A', version: '1.0.0', description: '', uniqueId: 'A.X', areas: {}, maps: [], textures: {}, data: {}, stamps: [], ...p });
const card = (kind: string, args: Step['args'] = {}): Step => { const s = newStep([...TRIGGERS, ...CHECKS, ...ACTIONS].find(c => c.kind === kind)!, kind); return { ...s, args: { ...s.args, ...args } }; };
const bp = (b: Partial<Blueprint> = {}): Blueprint => ({ id: 'b', name: 'Test', on: true, when: card('day'), only: [], steps: [card('message')], ...b });
const doc = (images: string[], props: MapDoc['props'] = {}): MapDoc => ({ w: images.length, h: 1, props, sheets: images.map((image, i) => ({ id: `s${i}`, image, first: i * 16 + 1, columns: 4, count: 16, props: {} })), layers: [{ id: 'Back', visible: true, cells: images.map((_, i) => i * 16 + 1), anim: {}, props: {} }, { id: 'Buildings', visible: true, cells: images.map((_, i) => i * 16 + 1), anim: {}, props: {} }] });
const px = () => ({ width: 16, height: 16, data: new Uint8Array(1024).fill(9) });
const source = (s: Partial<ExportSource> = {}): ExportSource => ({ map: () => doc(['Maps/paths']), originalMap: () => null, originalData: () => null, texture: px, originalTexture: () => null, textureSize: () => ({ w: 64, h: 64 }), encodePng: p => p.data, ...s });

test('two assets never share a file, even when only capital letters tell them apart', () => {
  const r = exportProject(project({ areas: { Town: { displayName: 'T' } }, maps: [`Maps/${MOD}_Town`, 'Maps/Town'], textures: Object.fromEntries([`Portraits/${MOD}_Abigail`, 'Portraits/Abigail', `Mods/${MOD}/GoldAx`, `Mods/${MOD}/Goldax`].map(t => [t, { w: 16, h: 16, isNew: true }])) }), source());
  const from = (JSON.parse(r.files['content.json'] as string).Changes as JsonObject[]).map(c => String(c.FromFile).toLowerCase()); assert.equal(from.length, 6); assert.equal(new Set(from).size, 6); for (const f of from) assert.ok(Object.keys(r.files).some(k => k.toLowerCase() === f), f);
});
test("your own picture never stands in for one of the game's on a map", () => {
  const own = `Mods/${MOD}/Paths`, r = exportProject(project({ areas: { Cave: { displayName: 'C' } }, maps: [`Maps/${MOD}_Cave`], textures: { [own]: { w: 64, h: 64, isNew: true } } }), source({ map: () => doc([own, 'Maps/paths']) }));
  const [mine, theirs] = [...(r.files['assets/maps/Maps_Cave.tmx'] as string).matchAll(/image source="([^"]+)"/g)].map(m => m[1]); assert.equal(theirs, 'paths.png'); assert.notEqual(mine.toLowerCase(), 'paths.png'); assert.ok(r.files[`assets/maps/${mine}`]);
});
test('whole numbers reach the C# as whole numbers', () => {
  const c = toCSharp(project({ blueprints: [bp({ steps: [card('give', { count: 1.6 }), card('buff', { amount: .5 }), card('wait', { seconds: .25 }), card('gold', { gold: 1e30 }), card('spawn', { x: 'abc' })] })] }));
  assert.ok(c.includes('GiveItem("(O)24", 2)')); assert.ok(c.includes('Boost("Speed", 0.5, 60)')); assert.ok(c.includes('Seconds(0.25)')); assert.ok(c.includes('ChangeMoney(2000000000)')); assert.ok(c.includes('"Town", 0, 60)'));
});
test('cards from a newer editor are explained, and an unknown check never passes', () => {
  const odd: Step = { id: 'q', kind: 'zzz', args: {} }, c = toCSharp(project({ blueprints: [bp({ only: [odd], steps: [odd, card('message')] }), bp({ name: 'Lost', when: odd })] }));
  assert.ok(c.includes('if (false) Run(')); assert.ok(!c.includes('Lost')); for (const b of [bp({ when: odd }), bp({ only: [odd] }), bp({ steps: [odd] })]) assert.match(problems(b).join(), /doesn't know the card "zzz"/);
});
test('damaged blueprints, pictures and lists are refused with a reason', () => {
  const step = (s: unknown) => ({ ...project(), blueprints: [{ ...bp(), steps: [s] }] }); let deep: Step = card('ask'); for (let i = 0; i < 200; i++) deep = { ...card('ask'), yes: [deep] };
  for (const bad of [step(null), step({ kind: 'message' }), step({ id: 'a', kind: 5 }), step({ ...card('ask'), yes: 'x' }), step(deep), { ...project(), blueprints: [{ ...bp(), only: [null] }] }, { ...project(), blueprints: [{ ...bp(), when: {} }] }, { ...project(), areas: { A: {} } }, { ...project(), textures: { a: {} } }, { ...project(), monsters: { a: 1 } }, { ...project(), translations: { de: { a: 1 } } }, { ...project(), rewards: { a: { items: [null] } } }, { ...project(), stamps: [{}] }, { ...project(), formerIds: 'x' }]) assert.throws(() => store.checkProject(structuredClone(bad)), /damaged/);
  assert.deepEqual(store.checkProject(step({ id: 'a', kind: 'day' })).blueprints![0].steps[0].args, {}); store.checkProject(project({ blueprints: [bp({ steps: [{ ...card('ask'), yes: [card('message')], no: [] }] })] }));
});
test('things that were deleted but are still used are listed', () => {
  const p = project({
    areas: { Cave: { displayName: 'Cave' } }, maps: [`Maps/${MOD}_Cave`], textures: { [`Mods/${MOD}/Here`]: { w: 1, h: 1, isNew: true } }, placed: [{ id: 'a', location: `${MOD}_Cave`, x: 1, y: 1, kind: 'item', ref: `(O)${MOD}_Lost`, mode: 'pickup', count: 1 }],
    data: { 'Data/Objects': { [`${MOD}_Kept`]: { Texture: `Mods/${MOD}/Here`, ContextTags: [`${MOD}_some_tag`], Id: `${MOD}_row` }, [`${MOD}_Odd`]: { Texture: `Mods\\${MOD}\\Gone`, Condition: `PLAYER_HAS_MAIL Current ${MOD}_note` } }, 'Data/Shops': { SeedShop: { Items: [{ Id: 'a', ItemId: `(O)${MOD}_Kept` }, { Id: 'b', ItemId: `(O)${MOD}_Lost` }] } }, 'Data/Events/Town': { [`${MOD}_Scene/n ${MOD}_note`]: `none/1 1/farmer 1 1 2 ${MOD}_Ghosty 2 2 2/mailReceived ${MOD}_flag/end` } },
    blueprints: [bp({ steps: [card('scene', { scene: `Town/${MOD}_Scene` }), card('give', { item: `(O)${MOD}_Lost` }), card('remember', { flag: `${MOD}_x` })] }), bp({ on: false, steps: [card('give', { item: `(O)${MOD}_Never` })] })],
  }), list = missing(p, { map: () => doc(['Maps/paths'], { Warp: `0 0 ${MOD}_Nowhere 1 1 0 1 ${MOD}_Cave 1 1` }) });
  assert.deepEqual(list.map(l => /^"([^"]+)"/.exec(l)![1]).sort(), ['Ghosty', 'Gone', 'Lost', 'Nowhere']); assert.match(list.find(l => l.startsWith('"Lost"'))!, /Shops: Seed Shop, things you placed, the blueprint Test/);
});
test('ready-made scenery keeps its layer, while a copied piece goes where you paint', () => {
  const d = doc(['Maps/paths']), piece = { name: 'Bench', w: 1, h: 1, layers: [{ id: 'Buildings', cells: [{ img: 'Maps/paths', idx: 3 }] }] };
  assert.deepEqual(stampEdits(d, piece, 0, 0, 'Back').map(e => e.layer), ['Back']); assert.deepEqual(stampEdits(d, { ...piece, fixed: true }, 0, 0, 'Back').map(e => e.layer), ['Buildings']);
});

test('a new festival is not reported as using something that was deleted', () => {
  const scene = { ...festivalScene('event1/-1000 -1000/farmer 0 0 2'), actors: [{ name: 'farmer', x: 5, y: 6, dir: 0 }] }, of = (map: string) => missing(project({ areas: { Cave: { displayName: 'Cave' } }, data: { 'Data/Festivals/FestivalDates': { summer18: 'Kite Day' }, 'Data/Festivals/summer18': { name: 'Kite Day', conditions: 'Town/900 1400', 'set-up': festivalSetup('summer18', scene, map) } } }), { map: () => doc(['Maps/paths']) });
  assert.deepEqual(of(`${MOD}_Cave`), []); assert.match(of(`${MOD}_Gone`)[0], /^"Gone" isn't in this mod any more/);
});
test('every project gets a unique ID and a folder name that works on Windows', noGame, () => {
  const a = store.newProject('Same Name', 'Me'), b = store.newProject('Same Name', 'Me'), c = store.duplicate(a.id), d = store.duplicate(a.id); assert.equal(new Set([a, b, c, d].map(p => p.uniqueId.toLowerCase())).size, 4); assert.deepEqual(store.sharers(a), []);
  for (const n of ['CON', 'nul', 'Com1']) assert.ok(!/^(con|nul|com1)$/.test(store.freeId(n)), n); assert.equal(store.freeId('console'), 'console');
});
test('code that comes in a file has to be allowed first, and a failed import leaves nothing behind', noGame, () => {
  const p = store.newProject('Coded', 'Me'); p.blueprints = [bp({ on: false, steps: [{ ...card('ask'), no: [card('code', { code: 'Evil();' })] }] })]; store.saveProject(p); assert.equal(store.loadProject(p.id).unchecked, undefined); assert.ok(hasOwnCode(p));
  const files = unzip(zip(store.projectFiles(p.id))); assert.equal(store.importProject({ ...files, 'project.json': Buffer.from(JSON.stringify({ ...p, unchecked: false })) }).unchecked, true);
  assert.equal(store.importProject({ 'project.json': Buffer.from(JSON.stringify({ ...p, blueprints: [bp()], unchecked: true })) }).unchecked, undefined);
  const before = readdirSync(store.projectsDir).sort(); assert.throws(() => store.importProject({ 'project.json': Buffer.from(JSON.stringify({ ...p, maps: ['Maps/A'] })) }), /missing/); assert.deepEqual(readdirSync(store.projectsDir).sort(), before);
});
test('after a rename or a new ID, the old folder goes away and nobody else is touched', () => {
  const dir = path.join(tmp, 'Mods'), manifest = (id: string) => ({ 'manifest.json': JSON.stringify({ UniqueID: id }), 'assets/a.txt': 'a' }), ids = ['A.New', 'A.Old'];
  store.writeMod(path.join(dir, '[CP] Old'), 'A.Old', manifest('A.Old')); store.writeMod(path.join(dir, '[CP] Other'), 'B.B', manifest('B.B')); mkdirSync(path.join(dir, '[CP] Hand')); writeFileSync(path.join(dir, '[CP] Hand/manifest.json'), manifest('A.Old')['manifest.json']); store.writeMod(path.join(dir, '[CP] Kept'), 'A.Old', manifest('A.Old')); writeFileSync(path.join(dir, '[CP] Kept/notes.txt'), 'mine');
  store.removeOld(dir, ['[CP] New'], ids); store.writeMod(path.join(dir, '[CP] New'), ids, manifest('A.New'));
  assert.deepEqual(readdirSync(dir).sort(), ['[CP] Hand', '[CP] Kept', '[CP] New', '[CP] Other']); assert.deepEqual(readdirSync(path.join(dir, '[CP] Kept')), ['notes.txt']); assert.throws(() => store.checkFree(path.join(dir, '[CP] Other'), ids), /left alone/); store.checkFree(path.join(dir, '[CP] New'), ids);
  assert.ok(readFileSync(path.join(dir, '[CP] New/manifest.json'), 'utf8').includes('A.New'));
});
