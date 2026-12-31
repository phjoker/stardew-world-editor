// Packs a map with every picture it uses, so Tiled can open it. Bringing it back is the browser's job; see src/Tiled.tsx.
import type { MapDoc, Project } from '../shared/model.ts';
import { MOD } from '../shared/model.ts';
import { sheetsInUse } from '../shared/tiled.ts';
import { toTmx } from '../shared/tmx.ts';
import { exportSource } from './store.ts';

const ABOUT = `Open the .tmx file in Tiled (https://www.mapeditor.org). Keep the pictures beside it, so Tiled can show the tiles.

To bring the map back, open the World tab in the editor, choose "Open a Tiled map" and pick this folder.

Many of these pictures belong to Stardew Valley. They are here so you can work on the map. Please don't share them.
`;

export function forTiled(p: Project, asset: string): { name: string; files: Record<string, string | Uint8Array> } {
  const src = exportSource(p), doc = p.maps.includes(asset) ? src.map(asset) : src.originalMap(asset); if (!doc) throw new Error('That map no longer exists.');
  const used = sheetsInUse(doc), size = new Map<string, { w: number; h: number }>(), names = new Map<string, string>(), files: Record<string, string | Uint8Array> = {};
  const sheets = doc.sheets.filter(s => { try { size.set(s.image, src.textureSize(s.image)); return true; } catch (e) { if (used.has(s)) throw e; return false; } });
  for (const { image } of [...sheets].sort((a, b) => +a.image.includes(MOD) - +b.image.includes(MOD))) { // the game's pictures keep their names, and the mod's own fit around them
    if (names.has(image)) continue; const base = image.includes(MOD) ? image.split('/').pop()!.replace(`${MOD}_`, '').replace(/[^\w.-]+/g, '_') : image.replace(/^Maps\//, '');
    const taken = new Set([...names.values()].map(n => n.toLowerCase())); let file = `${base}.png`; for (let n = 2; taken.has(file.toLowerCase()); n++) file = `${base}_${n}.png`; names.set(image, file);
    const px = p.textures[image] ? src.texture(image) : src.originalTexture(image); if (px) files[file] = src.encodePng(px);
  }
  const name = asset.replace(/^Maps\//, '').replace(`${MOD}_`, '').replace(/[^\w.-]+/g, '_'), out: MapDoc = { ...doc, sheets };
  files[`${name}.tmx`] = toTmx(out, i => names.get(i)!, i => size.get(i)!).replaceAll(MOD, p.uniqueId); files['READ ME.txt'] = ABOUT;
  return { name, files: Object.fromEntries(Object.entries(files).map(([f, b]) => [`${name}/${f}`, b])) };
}
