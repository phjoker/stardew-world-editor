// Every card a blueprint can use. The editor builds its forms from this list, and the C# writer uses the same list.
import type { Args, Blueprint, Project, Step } from './model.ts';
import { MOD } from './model.ts';
import { MONSTERS } from './monsters.ts';
import { keyFor } from './translate.ts';

export type ArgType = 'text' | 'long' | 'number' | 'item' | 'person' | 'place' | 'tile' | 'time' | 'season' | 'weather' | 'day' | 'monster' | 'sound' | 'buff' | 'scene' | 'letter' | 'check' | 'layer' | 'key' | 'code' | 'quest' | 'shop' | 'music' | 'recipe' | 'skill';
export interface Arg { name: string; label: string; type: ArgType; start: string | number | boolean; optional?: boolean }
interface Out { s: (v: unknown) => string; /** Text a player reads, which may have translations. */ t: (v: unknown) => string; n: (v: unknown) => string; /** Whole numbers, for anything the game counts in ones. */ i: (v: unknown) => string; id: () => string }
export interface Card { kind: string; name: string; group: string; args: Arg[]; branch?: [string, string]; code: (a: Args, o: Out) => string }
const arg = (name: string, label: string, type: ArgType, start: Arg['start'], optional = false): Arg => ({ name, label, type, start, optional });
const spot = [arg('place', 'Place', 'place', 'Town'), arg('x', 'Tile across', 'tile', 30), arg('y', 'Tile down', 'tile', 60)];

/** `code` gives the call that registers the trigger; GO stands for "run this blueprint". */
const GO = '\u0002', ANSWER = '\u0001'; // quoted text never contains these, so swapping them in later is safe
export const TRIGGERS: Card[] = [
  { kind: 'day', name: 'A new day starts', group: 'Time', args: [], code: () => `OnDay(${GO});` },
  { kind: 'time', name: 'The clock reaches a time', group: 'Time', args: [arg('time', 'Time', 'time', 900)], code: (a, o) => `OnTime(${o.i(a.time)}, ${GO});` },
  { kind: 'every', name: 'Every few seconds', group: 'Time', args: [arg('seconds', 'Seconds', 'number', 10)], code: (a, o) => `OnEvery(${o.n(a.seconds)}, ${GO});` },
  { kind: 'enter', name: 'The player enters a place', group: 'Places', args: [arg('place', 'Place', 'place', 'Town')], code: (a, o) => `OnEnter(${o.s(a.place)}, ${GO});` },
  { kind: 'step', name: 'The player steps on a tile', group: 'Places', args: spot, code: (a, o) => `OnStep(${o.s(a.place)}, ${o.i(a.x)}, ${o.i(a.y)}, ${GO});` },
  { kind: 'click', name: 'The player clicks a tile', group: 'Places', args: spot, code: (a, o) => `OnClick(${o.s(a.place)}, ${o.i(a.x)}, ${o.i(a.y)}, ${GO});` },
  { kind: 'use', name: 'The player uses an item', group: 'Items', args: [arg('item', 'Item', 'item', '(O)24'), arg('spend', 'Using it uses it up', 'check', true)], code: (a, o) => `OnUse(${o.s(a.item)}, ${!!a.spend}, ${GO});` },
  { kind: 'eat', name: 'The player eats something', group: 'Items', args: [arg('item', 'Food', 'item', '(O)24')], code: (a, o) => `OnEat(${o.s(a.item)}, ${GO});` },
  { kind: 'got', name: 'The player gets an item', group: 'Items', args: [arg('item', 'Item', 'item', '(O)24')], code: (a, o) => `OnGot(${o.s(a.item)}, ${GO});` },
  { kind: 'talk', name: 'The player talks to someone', group: 'People', args: [arg('person', 'Person', 'person', 'Abigail')], code: (a, o) => `OnTalk(${o.s(a.person)}, ${GO});` },
  { kind: 'kill', name: 'An enemy is defeated', group: 'Enemies', args: [arg('monster', 'Enemy', 'monster', 'Green Slime')], code: (a, o) => `OnKill(${o.s(a.monster)}, ${GO});` },
  { kind: 'quest', name: 'A quest is finished', group: 'Quests', args: [arg('quest', 'Quest', 'quest', '')], code: (a, o) => `OnQuest(${o.s(a.quest)}, ${GO});` },
  { kind: 'fish', name: 'The player catches a fish', group: 'Items', args: [arg('item', 'Fish', 'item', '(O)145')], code: (a, o) => `OnFish(${o.s(a.item)}, ${GO});` },
  { kind: 'leave', name: 'The player leaves a place', group: 'Places', args: [arg('place', 'Place', 'place', 'Town')], code: (a, o) => `OnLeave(${o.s(a.place)}, ${GO});` },
  { kind: 'key', name: 'The player presses a key', group: 'Advanced', args: [arg('key', 'Key', 'key', 'K')], code: (a, o) => `OnKey(${o.s(a.key)}, ${GO});` },
];
export const CHECKS: Card[] = [
  { kind: 'once', name: 'This has never happened before', group: 'Check', args: [], code: (_, o) => `NotDoneYet(${o.s(o.id())})` },
  { kind: 'daily', name: "This hasn't happened today", group: 'Check', args: [], code: (_, o) => `NotDoneToday(${o.s(o.id())})` },
  { kind: 'chance', name: 'By chance', group: 'Check', args: [arg('percent', 'Chance in 100', 'number', 50)], code: (a, o) => `Chance(${o.n(a.percent)})` },
  { kind: 'season', name: "It's a certain season", group: 'Check', args: [arg('season', 'Season', 'season', 'spring')], code: (a, o) => `SeasonIs(${o.s(a.season)})` },
  { kind: 'weather', name: 'The weather is right', group: 'Check', args: [arg('weather', 'Weather', 'weather', 'Rain')], code: (a, o) => `WeatherIs(${o.s(a.weather)})` },
  { kind: 'weekday', name: "It's a certain day", group: 'Check', args: [arg('day', 'Day', 'day', 'Mon')], code: (a, o) => `DayIs(${o.s(a.day)})` },
  { kind: 'between', name: "It's between two times", group: 'Check', args: [arg('from', 'From', 'time', 600), arg('to', 'Until', 'time', 1200)], code: (a, o) => `TimeBetween(${o.i(a.from)}, ${o.i(a.to)})` },
  { kind: 'has', name: 'The player has an item', group: 'Check', args: [arg('item', 'Item', 'item', '(O)24'), arg('count', 'At least', 'number', 1)], code: (a, o) => `HasItem(${o.s(a.item)}, ${o.i(a.count)})` },
  { kind: 'money', name: 'The player has enough money', group: 'Check', args: [arg('gold', 'Gold', 'number', 500)], code: (a, o) => `HasMoney(${o.i(a.gold)})` },
  { kind: 'hearts', name: 'Someone likes the player', group: 'Check', args: [arg('person', 'Person', 'person', 'Abigail'), arg('hearts', 'Hearts, at least', 'number', 2)], code: (a, o) => `HasHearts(${o.s(a.person)}, ${o.i(a.hearts)})` },
  { kind: 'inplace', name: 'The player is in a place', group: 'Check', args: [arg('place', 'Place', 'place', 'Town')], code: (a, o) => `PlayerIn(${o.s(a.place)})` },
  { kind: 'onquest', name: 'The player is on a quest', group: 'Check', args: [arg('quest', 'Quest', 'quest', '')], code: (a, o) => `OnQuestNow(${o.s(a.quest)})` },
  { kind: 'didquest', name: 'The player has finished a quest', group: 'Check', args: [arg('quest', 'Quest', 'quest', '')], code: (a, o) => `FinishedQuest(${o.s(a.quest)})` },
  { kind: 'skill', name: 'The player is skilled enough', group: 'Check', args: [arg('skill', 'Skill', 'skill', 'Farming'), arg('level', 'Level, at least', 'number', 5)], code: (a, o) => `HasSkill(${o.s(a.skill)}, ${o.i(a.level)})` },
  { kind: 'flag', name: 'Something was remembered', group: 'Check', args: [arg('flag', 'Name', 'text', 'gate open')], code: (a, o) => `Remembers(${o.s(a.flag)})` },
  { kind: 'noflag', name: "Something wasn't remembered", group: 'Check', args: [arg('flag', 'Name', 'text', 'gate open')], code: (a, o) => `!Remembers(${o.s(a.flag)})` },
  { kind: 'query', name: "One of the game's own checks", group: 'Check', args: [arg('query', 'Game state query', 'text', 'PLAYER_FARMING_LEVEL Current 5')], code: (a, o) => `GameCheck(${o.s(a.query)})` },
];
/** A box opened while the screen is still black stops it from clearing, so cards that can open one wait for that first. */
const CLEAR = 'if (!Arrived()) yield return Arrived;\n';
/** `code` gives whole statements. A `yield return` waits before the next card runs. */
export const ACTIONS: Card[] = [
  { kind: 'message', name: 'Show a message', group: 'Talk', args: [arg('text', 'Message', 'long', 'You feel a warm breeze.')], code: (a, o) => `${CLEAR}ShowMessage(${o.t(a.text)});\nyield return BoxClosed;` },
  { kind: 'notice', name: 'Show a small notice', group: 'Talk', args: [arg('text', 'Notice', 'text', 'Something stirs nearby…')], code: (a, o) => `ShowNotice(${o.t(a.text)});` },
  { kind: 'says', name: 'Someone speaks', group: 'Talk', args: [arg('person', 'Person', 'person', 'Abigail'), arg('text', 'What they say', 'long', 'Did you hear that?$u')], code: (a, o) => `${CLEAR}Speak(${o.s(a.person)}, ${o.t(a.text)});\nyield return BoxClosed;` },
  { kind: 'ask', name: 'Ask the player', group: 'Talk', branch: ['yes', 'no'], args: [arg('text', 'Question', 'long', 'Drink from the spring?'), arg('yes', 'First answer', 'text', 'Yes'), arg('no', 'Second answer', 'text', 'No')], code: (a, o) => `${CLEAR}var ${ANSWER} = Ask(${o.t(a.text)}, ${o.t(a.yes)}, ${o.t(a.no)});\nyield return () => ${ANSWER}.Ready;` },
  { kind: 'if', name: 'Check something', group: 'Order', branch: ['If so', 'If not'], args: [], code: () => '' },
  { kind: 'wait', name: 'Wait', group: 'Order', args: [arg('seconds', 'Seconds', 'number', 1)], code: (a, o) => `yield return Seconds(${o.n(a.seconds)});` },
  { kind: 'give', name: 'Give an item', group: 'Player', args: [arg('item', 'Item', 'item', '(O)24'), arg('count', 'How many', 'number', 1)], code: (a, o) => `${CLEAR}GiveItem(${o.s(a.item)}, ${o.i(a.count)});` },
  { kind: 'take', name: 'Take an item', group: 'Player', args: [arg('item', 'Item', 'item', '(O)24'), arg('count', 'How many', 'number', 1)], code: (a, o) => `TakeItem(${o.s(a.item)}, ${o.i(a.count)});` },
  { kind: 'gold', name: 'Give or take gold', group: 'Player', args: [arg('gold', 'Gold, or a minus number to take it', 'number', 100)], code: (a, o) => `ChangeMoney(${o.i(a.gold)});` },
  { kind: 'heal', name: 'Change health and energy', group: 'Player', args: [arg('health', 'Health', 'number', 50), arg('energy', 'Energy', 'number', 50)], code: (a, o) => `Heal(${o.i(a.health)}, ${o.i(a.energy)});` },
  { kind: 'buff', name: 'Give a temporary boost', group: 'Player', args: [arg('buff', 'Boost', 'buff', 'Speed'), arg('amount', 'Amount', 'number', 1), arg('seconds', 'Lasts, in seconds', 'number', 60)], code: (a, o) => `Boost(${o.s(a.buff)}, ${o.n(a.amount)}, ${o.n(a.seconds)});` },
  { kind: 'warp', name: 'Move the player', group: 'Player', args: spot, code: (a, o) => `MovePlayer(${o.s(a.place)}, ${o.i(a.x)}, ${o.i(a.y)});\nyield return Arrived;` },
  { kind: 'friend', name: 'Change friendship', group: 'People', args: [arg('person', 'Person', 'person', 'Abigail'), arg('points', 'Points (250 is one heart)', 'number', 50)], code: (a, o) => `ChangeFriendship(${o.s(a.person)}, ${o.i(a.points)});` },
  { kind: 'letter', name: 'Send a letter for tomorrow', group: 'People', args: [arg('letter', 'Letter', 'letter', '')], code: (a, o) => `SendLetter(${o.s(a.letter)});` },
  { kind: 'scene', name: 'Play a cutscene', group: 'People', args: [arg('scene', 'Cutscene', 'scene', '')], code: (a, o) => `PlayCutscene(${o.s(a.scene)});\nyield return SceneOver;` },
  { kind: 'startquest', name: 'Start a quest', group: 'Quests', args: [arg('quest', 'Quest', 'quest', '')], code: (a, o) => `StartQuest(${o.s(a.quest)});` },
  { kind: 'endquest', name: 'Finish a quest', group: 'Quests', args: [arg('quest', 'Quest', 'quest', '')], code: (a, o) => `EndQuest(${o.s(a.quest)});` },
  { kind: 'learn', name: 'Teach a recipe', group: 'Player', args: [arg('recipe', 'Recipe', 'recipe', '')], code: (a, o) => `LearnRecipe(${o.s(a.recipe)});` },
  { kind: 'xp', name: 'Give skill experience', group: 'Player', args: [arg('skill', 'Skill', 'skill', 'Farming'), arg('points', 'Points', 'number', 50)], code: (a, o) => `GiveExperience(${o.s(a.skill)}, ${o.i(a.points)});` },
  { kind: 'shop', name: 'Open a shop', group: 'People', args: [arg('shop', 'Shop', 'shop', 'SeedShop')], code: (a, o) => `${CLEAR}OpenShop(${o.s(a.shop)});\nyield return BoxClosed;` },
  { kind: 'music', name: 'Change the music here', group: 'World', args: [arg('music', 'Music', 'music', 'playful')], code: (a, o) => `ChangeMusic(${o.s(a.music)});` },
  { kind: 'spawn', name: 'Bring in enemies', group: 'World', args: [arg('monster', 'Enemy', 'monster', 'Green Slime'), arg('count', 'How many', 'number', 1), ...spot], code: (a, o) => `SpawnEnemies(${o.s(a.monster)}, ${o.i(a.count)}, ${o.s(a.place)}, ${o.i(a.x)}, ${o.i(a.y)});` },
  { kind: 'drop', name: 'Drop an item on the ground', group: 'World', args: [arg('item', 'Item', 'item', '(O)24'), ...spot], code: (a, o) => `DropItem(${o.s(a.item)}, ${o.s(a.place)}, ${o.i(a.x)}, ${o.i(a.y)});` },
  { kind: 'open', name: 'Clear a blocked tile', group: 'World', args: spot, code: (a, o) => `ClearTile(${o.s(a.place)}, ${o.i(a.x)}, ${o.i(a.y)});` },
  { kind: 'explode', name: 'Explosion', group: 'World', args: [...spot, arg('size', 'Size', 'number', 3)], code: (a, o) => `Explode(${o.s(a.place)}, ${o.i(a.x)}, ${o.i(a.y)}, ${o.i(a.size)});` },
  { kind: 'rain', name: "Set tomorrow's weather", group: 'World', args: [arg('weather', 'Weather', 'weather', 'Rain')], code: (a, o) => `SetWeather(${o.s(a.weather)});` },
  { kind: 'sound', name: 'Play a sound', group: 'World', args: [arg('sound', 'Sound', 'sound', 'yoba')], code: (a, o) => `PlaySound(${o.s(a.sound)});` },
  { kind: 'remember', name: 'Remember something', group: 'Order', args: [arg('flag', 'Name', 'text', 'gate open')], code: (a, o) => `Remember(${o.s(a.flag)});` },
  { kind: 'forget', name: 'Forget something', group: 'Order', args: [arg('flag', 'Name', 'text', 'gate open')], code: (a, o) => `Forget(${o.s(a.flag)});` },
  { kind: 'code', name: 'Your own C#', group: 'Order', args: [arg('code', 'Code', 'code', 'Game1.player.jump();')], code: a => String(a.code ?? '') },
];
export const SOUNDS = ['yoba', 'achievement', 'bigSelect', 'coin', 'reward', 'getNewSpecialItem', 'healSound', 'wand', 'thunder', 'thunder_small', 'explosion', 'doorOpen', 'doorClose', 'openChest', 'stoneCrack', 'boulderBreak', 'leafrustle', 'dropItemInWater', 'waterSlosh', 'ghost', 'batScreech', 'slime', 'monsterdead', 'shadowpeep', 'dogWhining', 'cat', 'rooster', 'owl', 'crow', 'questcomplete', 'cameraNoise', 'fireball', 'furnace', 'hammer', 'parry', 'powerup', 'secret1', 'whistle'];
export const SKILLS = ['Farming', 'Fishing', 'Foraging', 'Mining', 'Combat'];
export const BUFFS = ['Speed', 'Luck', 'Attack', 'Defense', 'Farming', 'Fishing', 'Mining', 'Foraging', 'Magnetism'];

export const findCard = (kind: string, list: Card[]) => list.find(c => c.kind === kind);
export const newStep = (c: Card, id: string): Step => ({ id, kind: c.kind, args: Object.fromEntries(c.args.map(a => [a.name, a.start])), ...(c.branch ? { yes: [], no: [] } : {}) });
export const allSteps = (list: Step[]): Step[] => list.flatMap(s => [s, ...allSteps(s.yes ?? []), ...allSteps(s.no ?? [])]);

/** What still has to be filled in, in the player's words. */
export function problems(b: Blueprint): string[] {
  const out: string[] = [], look = (s: Step, list: Card[]) => { const c = findCard(s.kind, list); if (!c) { out.push(`This editor doesn't know the card "${s.kind}". Update the editor, or take the card away`); return; } for (const a of c.args) if (!a.optional && a.type !== 'check' && (s.args[a.name] === '' || s.args[a.name] == null)) out.push(`"${c.name}" needs: ${a.label.toLowerCase()}`); };
  look(b.when, TRIGGERS); b.only.forEach(s => look(s, CHECKS));
  for (const s of allSteps(b.steps)) { if (s.kind === 'if') { const c = findCard(String(s.args.check ?? ''), CHECKS); if (c) look({ ...s, kind: c.kind }, CHECKS); else out.push('"Check something" needs a check'); } else look(s, ACTIONS); }
  if (!b.steps.length) out.push('Nothing happens yet. Add a card under "Then"');
  return out;
}

export const quote = (v: unknown) => '"' + String(v ?? '').replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '"';
const number = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : '0'; };
const whole = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? String(Math.max(-2e9, Math.min(2e9, n))) : '0'; };
const comment = (s: string) => s.replace(/[\r\n\u0085\u2028\u2029]+/g, ' ');
const pad = (s: string, by: string) => s.split('\n').map(l => l && by + l).join('\n');

const live = (p: Project, id: string) => typeof p.data['Data/Quests']?.[id] === 'string';
/** Quest rewards for quests that still exist. */
export const questRewards = (p: Project) => Object.entries(p.rewards ?? {}).filter(([id, r]) => live(p, id) && (r.items.length > 0 || (r.person && r.points) || r.letter));
/** The game loses track of a quest about one of the mod's own enemies, because it reads "_" as a space. */
const ownHunt = (p: Project) => Object.values(p.data['Data/Quests'] ?? {}).some(q => typeof q === 'string' && q.startsWith('Monster/') && q.split('/')[4]?.startsWith(MOD));
export const needsCode = (p: Project) => !!(p.placed?.length || p.blueprints?.some(b => b.on) || questRewards(p).length || ownHunt(p));

/** Whether somebody wrote C# into this project by hand. */
export const hasOwnCode = (p: Project) => !!p.blueprints?.some(b => allSteps(b.steps).some(s => s.kind === 'code' && String(s.args.code ?? '').trim()));

/** Turns blueprints into readable C#. */
export function toCSharp(p: Project, keyOf?: Map<string, string>): string {
  const lit = (v: unknown) => quote(String(v ?? '').replaceAll(MOD, p.uniqueId)), said = (v: unknown) => { const k = keyOf?.get(keyFor(String(v ?? ''))); return k ? `T(${quote(k)})` : lit(v); }, active = (p.blueprints ?? []).filter(b => b.on && findCard(b.when.kind, TRIGGERS));
  const methods = active.map((b, i) => {
    let answers = 0; const out: Out = { s: lit, t: said, n: number, i: whole, id: () => b.id };
    const check = (s: Step) => findCard(s.kind, CHECKS)?.code(s.args, out) ?? 'false'; // a check nobody understands must not pass
    const body = (list: Step[], by: string): string => list.map(s => {
      const c = findCard(s.kind, ACTIONS); if (!c) return '';
      if (s.kind === 'code') return `#line 1 "Your C# in ${b.name.replace(/[^\w .,!?'-]+/g, ' ').trim()}"\n${c.code(s.args, out)}\n#line default\n`;
      let text = c.code(s.args, out), test = '';
      if (s.kind === 'ask') { const n = `answer${++answers}`; text = text.replaceAll(ANSWER, n); test = `${n}.First`; }
      if (s.kind === 'if') { const q = findCard(String(s.args.check ?? ''), CHECKS); test = q ? q.code(s.args, { ...out, id: () => s.id }) : 'false'; }
      if (test) text += `${text ? '\n' : ''}if (${test})\n{\n${body(s.yes ?? [], '    ')}}\n` + (s.no?.length ? `else\n{\n${body(s.no, '    ')}}\n` : ''); else text += '\n';
      return pad(text, by);
    }).join('');
    // "never before" and "not today" remember that they passed, so they have to be asked last
    const only = [...b.only].sort((x, y) => +/^(once|daily)$/.test(x.kind) - +/^(once|daily)$/.test(y.kind)), trigger = findCard(b.when.kind, TRIGGERS)!;
    const reg = trigger.code(b.when.args, out).replace(GO, () => only.length ? `() => { if (${only.map(check).join(' && ')}) Run(Blueprint${i + 1}()); }` : `() => Run(Blueprint${i + 1}())`);
    return { reg, name: comment(b.name), text: `    // ${comment(b.name)}\n    private IEnumerable<Func<bool>> Blueprint${i + 1}()\n    {\n${body(b.steps, '        ')}        yield break;\n    }\n` };
  });
  return `// Written by Stardew World Editor from this mod's blueprints.
using System;
using System.Collections.Generic;
using Microsoft.Xna.Framework;
using StardewModdingAPI;
using StardewValley;

public partial class ModEntry
{
    private void AddBlueprints()
    {
${methods.map(m => `        // ${m.name}\n        ${m.reg}\n`).join('')}    }

${methods.map(m => m.text).join('\n')}}
`;
}
/** The part of the C# that knows how to create each enemy. */
export function monstersCSharp(p: Project): string {
  const lines = Object.entries(MONSTERS).map(([n, m]) => `            ${quote(n)} => ${m.make},`).join('\n');
  const kinds = Object.entries(p.monsters ?? {}).filter(([id]) => p.data['Data/Monsters']?.[id]).map(([id, base]) => `        [${quote(id.replaceAll(MOD, p.uniqueId))}] = ${quote(base)},`).join('\n');
  return `using System.Collections.Generic;
using Microsoft.Xna.Framework;
using StardewValley.Monsters;

public partial class ModEntry
{
    /// <summary>New enemies, and the original enemy each one behaves like.</summary>
    private static readonly Dictionary<string, string> EnemyKinds = new()
    {
${kinds}
    };
    private static Monster MakeOriginal(string name, Vector2 at)
    {
        return name switch
        {
${lines}
            _ => new GreenSlime(at, 0)
        };
    }
    private static Monster TigerSlime(Vector2 at) { var slime = new GreenSlime(at, 0); slime.makeTigerSlime(); return slime; }
}
`;
}
