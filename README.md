[![Stardew World Editor — a cottage in the valley](docs/brand/banner.png)](https://phjoker.github.io/stardew-world-editor/)

<h1 align="center">Stardew World Editor</h1>
<p align="center">A free, open-source editor for making Stardew Valley mods without code.<br>Paint a new place, write its stories and walk through it in the game.</p>
<p align="center">
  <a href="https://phjoker.github.io/stardew-world-editor/"><strong>Explore the workshop ↗</strong></a> ·
  <a href="#start">Get started</a> ·
  <a href="#what-you-can-make">Features</a> ·
  <a href="#your-first-mod">Your first mod</a> ·
  <a href="#versions">Compatibility</a> ·
  <a href="#contribute">Contribute</a> ·
  <a href="https://ko-fi.com/phjoker">Support ♥</a>
</p>

> [!TIP]
> The website has a small painting demo to try. The editor itself runs on your own computer, with your copy of Stardew Valley.

## What you build is what you play

| In the editor | In the game |
|---|---|
| ![A grove with a cottage, a pond and a fenced field in the map editor](docs/img/world.webp) | ![The same grove in Stardew Valley](docs/img/game.webp) |

Press **Play** and the game opens on a throwaway farm with your mod in it. Keep editing, choose **Send my changes**, and the running game picks them up.

Each clip starts in the editor. The labels show when it switches to the real game.

![A path, a pond, cliffs and a fenced field are painted onto an empty meadow. Then the farmer runs through the same place in the game, now with a cottage and trees](docs/img/clips/land.gif)

| | |
|---|---|
| **Decorate, and see every season**<br>![A cottage, a bench, a boat and trees are placed, then the place is shown in summer, fall, winter and spring](docs/img/clips/deco.gif) | **Build a home**<br>![Two rooms are painted and furnished. Then the farmer opens the cottage door and walks through them](docs/img/clips/room.gif) |
| **Draw it yourself**<br>![Two eyes and a mouth are drawn on the parsnip. Then the farmer holds it up in the game](docs/img/clips/art.gif) | **Write what they say**<br>![A new line is typed for Lewis. Then he says it in the game: have you seen my purple shorts?](docs/img/clips/people.gif) |
| **Direct a scene**<br>![A cutscene plays in the editor. Then the same scene plays in the game: Leah greets the farmer and asks what they brought](docs/img/clips/scene.gif) | **Invent something new**<br>![Cards are added to a blueprint: after 6 pm, ask a question, then give a diamond. Then the farmer makes a wish at the pond at night](docs/img/clips/blueprint.gif) |

[See the clips in full quality ↗](https://phjoker.github.io/stardew-world-editor/#make)

## What you can make

| | |
|---|---|
| **Build your world** | **Maps and rooms:** paths, ponds, cliffs and fences that join up, houses, trees, exits, wallpaper and floors. Start fresh or change any map in the game. |
| **Tell its stories** | **People:** new villagers or the game's own, with dialogue, daily routines, gifts and looks.<br>**Quests:** goals, letters, rewards and follow-ups.<br>**Cutscenes:** drag people on a stage, add lines, feelings and choices.<br>**Festivals:** new ones on any free day, or changes to the game's own. |
| **Invent something new** | **Blueprints:** new mechanics from cards: when, only if, then.<br>**Items and data:** crops, fish, animals, weapons, machines, furniture, clothes, recipes, shops, buildings.<br>**Enemies:** new ones with their own look, health and drops. |
| **Finish and share** | **Art:** a built-in pixel editor, or drop in a PNG.<br>**Translations:** eleven languages.<br>**Play and export:** a temporary test farm, then one zip to share. |

| People | Quests |
|---|---|
| ![The People tab with a new villager's first line and its preview](docs/img/people.webp) | ![The quest editor with a delivery quest that starts with a letter](docs/img/quests.webp) |
| **Festivals** | **Art** |
| ![The festival editor with villagers standing on a decorated map](docs/img/festival.webp) | ![The pixel editor with a small lantern flower being drawn](docs/img/art.webp) |

## Versions

| | To run the editor | To press Play and test | To play a finished mod |
|---|---|---|---|
| Stardew Valley, on a computer | 1.6.14 or 1.6.15 | 1.6.14 or 1.6.15 | 1.6.14 or 1.6.15 |
| [Node.js](https://nodejs.org) | 22.18 or newer | 22.18 or newer | not needed |
| [.NET SDK](https://dotnet.microsoft.com/download) | 6 or newer | 6 or newer | not needed |
| [SMAPI](https://smapi.io) | for blueprints, enemies and placed items | 4.4 or newer | 4.4 or newer |
| [Content Patcher](https://www.nexusmods.com/stardewvalley/mods/1915) | not needed | 2.9 or newer | 2.9 or newer |

| System | Automatic tests | Tried in the real game |
|---|---|---|
| macOS | pass | yes, with 1.6.15 |
| Windows | pass | not yet |
| Linux | pass | not yet |

Game version 1.5 and older, phones and consoles aren't supported.

## Start

1. **Install [Node.js](https://nodejs.org) and the [.NET SDK](https://dotnet.microsoft.com/download).** On the .NET page, pick the SDK, not the Runtime. The newest version is fine.
2. **Get the editor.** [Download the ZIP](https://github.com/phjoker/stardew-world-editor/archive/refs/heads/main.zip) and unzip it, or clone it with Git:

   ```bash
   git clone https://github.com/phjoker/stardew-world-editor
   cd stardew-world-editor
   ```

3. **Start it.** In a terminal in the editor's folder (Command Prompt on Windows), run:

   ```bash
   npm install
   npm start
   ```

4. **Open http://localhost:5190**, type a name for your mod and choose **Create mod**.

The first start finds your game and copies its art, maps and data into `.cache` (about 35 MB), so it takes longer than the next ones. If the game is updated later, the editor reads it again by itself. To stop the editor, press Ctrl+C in the terminal.

### If something goes wrong

| What you see | What to do |
|---|---|
| `Could not find Stardew Valley` | The editor looks in the usual Steam and GOG folders. If yours is elsewhere, set `STARDEW_PATH` as shown below. |
| `The .NET SDK is needed to read the game` | Install the .NET SDK, then open a new terminal. |
| `Port 5190 is already in use` | The editor is probably open already. To use another port, set `PORT`, for example to `5200`. |
| PowerShell won't run `npm` | Use Command Prompt instead. |
| Play can't be pressed | The Play window says what's missing, usually SMAPI or Content Patcher. |

On macOS and Linux:

```bash
STARDEW_PATH="/path/to/Stardew Valley" npm start
```

In Command Prompt on Windows:

```bat
set "STARDEW_PATH=D:\Games\Stardew Valley"
npm start
```

## Your first mod

A small one to try, from an empty clearing to a zip:

1. In **World**, choose New area and name it. Paint a sandy path and a pond, then use Exit to connect it to a place in the valley.
2. In **People**, choose New person and write what they say when you first meet. They start out in the town square. To move them in, open your area in World and drag them over from the People list on the right.
3. In **Quests**, choose New quest. Have them ask for something, and pick a reward.
4. Press **Play** to try it on a temporary farm. Change something and choose **Send my changes** while the game runs. Blueprints and enemies need the game stopped and played again.
5. Choose **Make mod** to get the zip.

The [website](https://phjoker.github.io/stardew-world-editor/#ideas) has pictures for each step.

### Every tool

1. **World**: choose New area, or open any map in the game. Paint terrain (paths, raised ground, water, fences) and the edges join up by themselves. Place scenery, any item or machine, enemies and people. Use Exit to connect two places. Maps made in [Tiled](https://www.mapeditor.org) work too: **Open a Tiled map** brings one in (.tmx), and **Save for Tiled** gives you any map with its pictures, to change there and open again.
2. **Items and data**: change prices, seasons, drops and shop stock, or add your own items, crops, fish, animals, weapons, machines, furniture, hats, boots, shirts, recipes, letters, shops, buildings and enemies. A new one starts as a copy of something in the game.
3. **People**: dialogue, daily routines, gifts and looks.
4. **Quests**: what the player has to do, how it starts, and the rewards.
5. **Cutscenes**: drag people to make them walk, add steps and choices, and press Play. The game's own scenes can be opened and changed too.
6. **Festivals**: change the game's own or add one on any free day. New festivals have guests, talk, music and shops, but no built-in contests.
7. **Blueprints**: new mechanics without code. Pick when it happens, what must be true, and what it does. "See the C#" shows the code it writes, and the "Your own C#" card takes anything the cards can't do.
8. **Art**: redraw any picture, mirror, flip or turn it, or save it as a PNG, change it in another program and open it again.
9. **Play**: starts the game on a throwaway farm with your mod in it. **Send my changes** updates it while it runs.
10. **Make mod**: writes the mod and a zip to share into the project's `export` folder, or puts the mod straight into the game's mod folder.

For houses, choose "Indoors, with a room to build on" in New area and paint rooms; walls and doorways join up. **Translations** are under your mod's name at the top left.

## Together with other mods

Mods made here only write what you changed, so they work next to other mods. To also see and edit what your installed mods add, click your mod's name at the top left, choose **Game and mods**, and read your mods. The editor starts the game once in a separate folder, collects the result, and lists any mods the game refused to load. If you change something that belongs to another mod, that mod is listed as required.

Two mods that change the same tile or the same value still clash, and the one loaded last wins. Items that live in another framework's own files, such as Json Assets, aren't editable.

## Your files and your saves

- **Your mods** are in the `projects` folder and save by themselves. If you replace the editor with a newer ZIP, move that folder across. With Git, run `git pull` and `npm install`.
- **Backups** are under your mod's name at the top left. The editor keeps the last 20 versions, about one for every 20 minutes of work. **Save a copy** gives you a zip to keep somewhere else.
- **Copies from other people** can hold their own C#, which can do anything on your computer. The editor won't play or build such a mod until you allow it, so read the code under Blueprints first.
- **Deleted mods** move to `projects/.deleted`, so you can get them back by hand.
- **Test plays** use a temporary farm, with their own settings and saves, away from yours.
- **Your real farm** is different. Once you put a mod in the game's own mods folder, it can change that farm like any other mod. Back up the save first.

## Privacy and safety

The editor runs on your own computer and only accepts connections from it. There is no account and no tracking. Setting up downloads the packages it is built from, and .NET may download more the first time. It reads your own copy of the game. It leaves the game's folder alone unless you choose to put a finished mod there. The one exception is SMAPI itself, which may refresh its own list of known harmful mods whenever the game starts, as it does in normal play.

## Good to know

- Trees, bushes and rocks are created when a place is first added to a save. On the game's original maps, new ones only appear in new saves.
- Terrain joins up with terrain painted in this editor. It doesn't reshape cliffs and paths already drawn on the game's own maps.
- Blueprints and placed enemies are compiled into a small SMAPI mod, which goes in the same zip as the Content Patcher pack. Players don't need the .NET SDK.
- That SMAPI mod includes a small part of this editor, so Make mod adds the editor's licence to it as `Stardew World Editor licence.txt`. Leave the file in when you share the mod. The rest of the mod is yours.
- Placed enemies come back each morning and are taken out before the game saves, so a save stays clean if the mod is removed.
- A new item starts with a copy of the game's picture. Make mod lists the ones you haven't redrawn yet.
- Pieces copied from the game's maps use the game's own tile art, which players already have. Don't upload the `.cache` folder anywhere.

## Contribute

Bug reports, ideas and code are all welcome. Trying it with the game on Windows or Linux would help most. [CONTRIBUTING.md](CONTRIBUTING.md) explains how the code is laid out and how to test it.

```bash
npm run dev
npm test
npm run typecheck
```

Found a problem? Open an [issue](https://github.com/phjoker/stardew-world-editor/issues) with what you did, what happened, and your game and SMAPI versions. Check a log before you post it: it can contain your computer's user name.

## Support

The editor is free, with no ads and no tracking. If you enjoy it, you can [buy me a coffee on Ko-fi](https://ko-fi.com/phjoker). Saying what went wrong in an [issue](https://github.com/phjoker/stardew-world-editor/issues) helps just as much.

<a href="https://ko-fi.com/phjoker"><img alt="Buy me a coffee on Ko-fi" src="https://img.shields.io/badge/Buy%20me%20a%20coffee-276044?style=for-the-badge&logo=kofi&logoColor=fff8df"></a>

## Thanks and rights

The editor is free to use, change and share under the [MIT licence](LICENSE). The licence covers the editor's own code, not Stardew Valley or its art.

This is a fan project. It is not affiliated with or endorsed by ConcernedApe. Stardew Valley and the game art shown in the pictures belong to ConcernedApe. None of the game's files are in this repository; you need your own copy.

The website's headings are set in [Fraunces](https://github.com/undercasetype/Fraunces), used under the [SIL Open Font License](docs/brand/OFL.txt).

Mods made here run on [SMAPI](https://smapi.io) and [Content Patcher](https://www.nexusmods.com/stardewvalley/mods/1915), both by Pathoschild.
