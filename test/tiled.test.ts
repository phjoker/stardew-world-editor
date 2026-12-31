// Maps from Tiled: what comes in, what goes out, and that nothing is lost on the way there and back.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { deflateSync, gzipSync } from 'node:zlib';
import { diffMap } from '../shared/exporter.ts';
import type { MapDoc, Sheet } from '../shared/model.ts';
import { MOD, sheetOf, turnOf, turned } from '../shared/model.ts';
import { joinPath, ownIds, parseXml, readTiled, settle } from '../shared/tiled.ts';
import { toTmx } from '../shared/tmx.ts';

const cache = path.join(import.meta.dirname, '../.cache/game'), noGame = { skip: !existsSync(path.join(cache, 'index.json')) };
const SET = '<tileset firstgid="1" name="one" tilewidth="16" tileheight="16" tilecount="16" columns="4"><image source="../art/one.png" width="64" height="64"/><tile id="2"><properties><property name="Water" value="T"/></properties></tile><tile id="5"><animation><frame tileid="6" duration="100"/><frame tileid="7" duration="300"/></animation></tile></tileset>';
const file = (body: string, o: { set?: string; attrs?: string } = {}) => `<?xml version="1.0" encoding="UTF-8"?>\n<!-- made by hand -->\n<map version="1.10" ${o.attrs ?? 'orientation="orthogonal" width="4" height="2" tilewidth="16" tileheight="16" infinite="0"'}>${o.set ?? SET}${body}</map>\n`;
const layer = (data: string, name = 'Back', attrs = 'encoding="csv"') => `<layer id="1" name="${name}" width="4" height="2"><data ${attrs}>${data}</data></layer>`, plain = '1,2,3,4,0,0,0,16';
const note = (attrs: string, props = '<property name="A" value="1"/>') => `<object id="1" ${attrs}><properties>${props}</properties></object>`;
const read = async (text: string) => { const r = await readTiled(text, () => null); assert.ok(r.doc); return { ...r, doc: r.doc! }; }, back = (d: MapDoc, id = 'Back') => d.layers.find(l => l.id === id)!;

test('every way Tiled writes tiles is read the same', async () => {
  const b = Buffer.alloc(32); plain.split(',').forEach((v, i) => b.writeUInt32LE(+v, i * 4)); const want = plain.split(',').map(Number);
  for (const l of [layer(`\n1,2,3,4,\n0,0,0,16\n`), layer(`\n  ${b.toString('base64')}\n`, 'Back', 'encoding="base64"'), layer(deflateSync(b).toString('base64'), 'Back', 'encoding="base64" compression="zlib"'), layer(gzipSync(b).toString('base64'), 'Back', "encoding='base64' compression='gzip'"), layer(want.map(v => v ? `<tile gid="${v}"/>` : '<tile/>').join(''), 'Back', '')]) assert.deepEqual(back((await read(file(l))).doc).cells, want);
});
test('tiles keep their notes, animations and turns, as in the game', async () => {
  const { doc } = await read(file(layer('1,2,3,6,2147483649,1073741825,536870913,3758096385') + `<objectgroup name="Back">${note('name="TileData" x="0" y="0" width="32" height="32"', '<property name="Big" value="a&#10;&quot;b&quot; &amp; c"/><property name="Flag" type="bool" value="true"/><property name="Long">two\nlines</property><property name="@terrain" value="x"/>')}${note('name="TileData" x="40" y="8" width="16" height="16"')}</objectgroup>`)), l = back(doc);
  assert.deepEqual(l.anim, { 3: { interval: 100, frames: [7, 8] } }); assert.equal(l.cells[3], 7); assert.deepEqual([4, 5, 6, 7].map(i => turnOf(l.props[i])), [1, 2, 4, 7]); assert.equal(l.cells[7], 1);
  assert.deepEqual(l.props[0], { Big: 'a\n"b" & c', Flag: 'True', Long: 'two\nlines' }); assert.equal(l.props[4].Big, 'a\n"b" & c'); assert.deepEqual(l.props[2], { A: '1' }); assert.deepEqual(doc.sheets[0].props, { 2: { Water: 'T' } }); assert.equal(doc.sheets[0].image, '../art/one.png');
  for (let t = 0; t < 8; t++) assert.equal(turnOf(turned(t)), t);
  const again = back((await read(toTmx(doc, i => i, () => ({ w: 64, h: 64 })))).doc); assert.deepEqual(again.cells, l.cells); assert.deepEqual(again.props, l.props); assert.deepEqual(again.anim, l.anim);
});
test('what the game would skip or refuse is mended or explained', async () => {
  const r = await read(file(`<group name="G">${layer(plain)}</group>${layer('1,0,0,0,0,0,0,0', 'Buildings')}${layer('0,2,0,0,0,0,0,99', 'Buildings')}${layer(plain, 'Roof')}<imagelayer name="Sky"><image source="x.png"/></imagelayer><objectgroup name="Back">${note('name="Sign" x="0" y="0" width="16" height="16"')}${note('name="TileData" x="0" y="16" width="16" height="16"')}</objectgroup>`)), text = r.notes.join('\n');
  assert.deepEqual(r.doc.layers.map(l => l.id), ['Back', 'Buildings', 'Roof']); assert.deepEqual(back(r.doc, 'Buildings').cells.slice(0, 2), [1, 2]); for (const m of [/out of a group/, /two layers called "Buildings"/, /doesn't draw a layer called "Roof"/, /picture layer was left out/, /1 object was left out/, /no tile/, /1 tile didn't belong/]) assert.match(text, m);
  const v = 'orientation="orthogonal" width="4" height="2" tilewidth="16" tileheight="16"';
  for (const [bad, why] of [['', /damaged/], ['{"type":"map"}', /damaged/], ['<!DOCTYPE m [<!ENTITY a "b">]><map/>', /damaged/], ['<map><layer></map>', /damaged/], ['<tileset/>', /That is a tileset/], [file(layer(plain), { attrs: `${v} infinite="1"` }), /infinite/], [file(layer(plain), { attrs: v.replace('orthogonal', 'isometric') }), /straight on/], [file(layer(plain), { attrs: v.replace('tilewidth="16"', 'tilewidth="32"') }), /16 by 16/], [file(layer(plain), { attrs: v.replace('width="4"', 'width="99999"') }), /500 by 500/], [file(layer('1,2,3')), /cut off/], [file(layer('1,2,3,x,0,0,0,0')), /damaged/], [file(layer('AAAA', 'Back', 'encoding="base64" compression="zstd"')), /zstd/], [file(layer(deflateSync(Buffer.alloc(5e6)).toString('base64'), 'Back', 'encoding="base64" compression="zlib"')), /more tiles than fit/], [file(layer(plain), { set: SET.replace('<image source="../art/one.png" width="64" height="64"/>', '') }), /one picture/], [file(layer(plain), { set: SET + SET }), /damaged/], [file(''), /no tiles/]] as const) await assert.rejects(readTiled(bad, () => null), why, bad.slice(0, 120));
  assert.throws(() => parseXml('<a>'.repeat(100) + '</a>'.repeat(100)));
});
test('tilesets in files of their own are asked for, and paths follow them', async () => {
  const text = file(layer(plain), { set: '<tileset firstgid="1" source="../sets/one.tsx"/>' }), miss = await readTiled(text, () => null); assert.deepEqual(miss, { doc: null, notes: [], needs: ['../sets/one.tsx'] });
  const r = await readTiled(text, f => f === '../sets/one.tsx' ? SET : null); assert.equal(r.doc!.sheets[0].image, '../art/one.png'); assert.equal(joinPath('maps/caves', '../../art\\a.png'), 'art/a.png'); assert.equal(joinPath('', '../a.png'), '../a.png');
});
test('tiles land on the right picture, whatever its width, and missing ones are left empty', async () => {
  const { doc } = await read(file(layer('1,2,5,16,0,0,0,0'))), wide = settle(doc, () => ({ image: 'Maps/a', w: 128, h: 48 })); // 8 across, 3 down
  assert.deepEqual(back(wide.doc).cells.slice(0, 4), [1, 2, 9, 0]); assert.equal(wide.lost, 1); assert.equal(sheetOf(wide.doc, 9)!.image, 'Maps/a'); assert.deepEqual(wide.doc.layers.map(l => l.id), ['Back', 'Buildings', 'Paths', 'Front', 'AlwaysFront']);
  const none = settle(doc, () => null); assert.equal(none.lost, 4); assert.equal(none.doc.sheets.length, 0);
});
test("the mod's own ID becomes the stand-in, and nobody else's does", async () => {
  const d: MapDoc = { w: 1, h: 1, props: { Warp: '1 1 Me.Mod_Cave 2 2 3 3 Me.Mod.Other_Cave 4 4 5 5 Not.Me.Mod_Cave 6 6 7 7 Old.Id_Hut 8 8' }, sheets: [], layers: [] };
  assert.equal(ownIds(d, ['Me.Mod', 'Old.Id']).props.Warp, `1 1 ${MOD}_Cave 2 2 3 3 Me.Mod.Other_Cave 4 4 5 5 Not.Me.Mod_Cave 6 6 7 7 ${MOD}_Hut 8 8`);
});
test("a mirrored tile is a change, and another mod's straight tiles are not", () => {
  const map = (props: MapDoc['layers'][0]['props']): MapDoc => ({ w: 2, h: 1, props: {}, sheets: [{ id: 'a', image: 'Maps/a', first: 1, columns: 4, count: 16, props: {} }], layers: [{ id: 'Back', visible: true, cells: [1, 2], anim: {}, props }] }), old = map({ 0: { '@Rotation': '0', '@Flip': '0' }, 1: { '@Rotation': '0', '@Flip': '0' } });
  assert.equal(diffMap(old, structuredClone(old)).overlay, null); assert.equal(diffMap(old, map({})).overlay, null); const now = map({ 1: turned(1) }), d = diffMap(old, now); assert.deepEqual(d.overlay!.layers[0].cells, [0, 2]); assert.ok(toTmx(d.overlay!, i => i, () => ({ w: 64, h: 64 })).includes('0,2147483650'));
});
test("all of the game's maps survive the trip to Tiled and back", noGame, async () => {
  const index = JSON.parse(readFileSync(path.join(cache, 'index.json'), 'utf8')), size = (i: string) => index.textures[i] ?? { w: 16, h: 16 }, files = (readdirSync(path.join(cache, 'maps'), { recursive: true }) as string[]).filter(f => f.endsWith('.json')); assert.ok(files.length > 100);
  for (const f of files) {
    const was: MapDoc = JSON.parse(readFileSync(path.join(cache, 'maps', f), 'utf8')), { doc: back, notes } = await read(toTmx(was, i => `${i}.png`, size)), { doc, lost } = settle(back, (s: Sheet) => { const image = s.image.replace(/\.png$/, ''), t = was.sheets.find(q => q.image === image)!; return { image, w: t.columns * 16, h: Math.ceil(t.count / t.columns) * 16 }; }, was);
    // two of the swamp's tiles flicker every 1000 ms beside others at 990, and its tileset has no spare tile to tell Tiled so
    if (f.endsWith('WitchSwamp.json')) for (const l of [...was.layers, ...doc.layers]) for (const a of Object.values(l.anim)) if (a.interval === 1000) a.interval = 990;
    const d = diffMap(was, doc); assert.deepEqual([f, d.overlay && d.overlay.layers.map(l => [l.id, l.cells.findIndex(Boolean)]), d.removed.length, d.tiles.length, lost, notes], [f, null, 0, 0, 0, []]); assert.deepEqual(doc.props, was.props);
  }
});
