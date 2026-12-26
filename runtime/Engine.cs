// The small runtime that Stardew World Editor puts inside a mod with blueprints, placed items or enemies.
// Copyright (c) 2026 phjoker. MIT licence: https://github.com/phjoker/stardew-world-editor/blob/main/LICENSE
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using Microsoft.Xna.Framework;
using StardewModdingAPI;
using StardewModdingAPI.Events;
using StardewModdingAPI.Utilities;
using StardewValley;
using StardewValley.Buffs;
using StardewValley.Menus;
using StardewValley.Monsters;
using StardewValley.Objects;
using SObject = StardewValley.Object;

public partial class ModEntry : Mod
{
    private readonly List<Action> dayStarts = new();
    private readonly List<(int Time, Action Go)> times = new();
    private readonly List<(int Ticks, Action Go)> timers = new();
    private readonly List<(string Place, Action Go)> entries = new();
    private readonly List<(string Place, Point Tile, Action Go)> steps = new(), clicks = new();
    private readonly List<(string Item, bool Spend, Action Go)> uses = new();
    private readonly List<(string Name, Action Go)> meals = new(), gets = new(), talks = new(), kills = new();
    private readonly List<(string Name, Action Go)> leaves = new(), catches = new(), quests = new();
    private readonly List<(SButton Key, Action Go)> keys = new();
    private readonly PerScreen<List<StardewValley.Quests.Quest>> following = new(() => new());
    private readonly PerScreen<List<Running>> running = new(() => new());
    private readonly PerScreen<(string Place, Point Tile)> last = new(() => ("", Point.Zero));
    private readonly PerScreen<bool> eating = new();
    private string Uid => this.ModManifest.UniqueID;
    /// <summary>The ID of the mod this code belongs to, which its items, quests and places start with.</summary>
    private string Base => this.Uid.EndsWith(".Code") ? this.Uid[..^5] : this.Uid;
    /// <summary>Text in the player's language, from the i18n folder.</summary>
    private string T(string key) => this.Helper.Translation.Get(key);
    private class Running { public IEnumerator<Func<bool>> Steps; public Func<bool> Ready; }

    public override void Entry(IModHelper helper)
    {
        this.AddBlueprints();
        helper.Events.GameLoop.DayStarted += (_, _) => { this.PlaceThings(); this.dayStarts.ForEach(go => go()); foreach (var t in this.times) if (t.Time <= 600) t.Go(); }; // the day begins at 6:00, so the clock never moves to it
        helper.Events.GameLoop.DayEnding += (_, _) => { this.running.Value.Clear(); this.RemoveEnemies(); };
        helper.Events.GameLoop.ReturnedToTitle += (_, _) => { this.running.ResetAllScreens(); this.following.ResetAllScreens(); };
        helper.Events.GameLoop.TimeChanged += (_, e) => { foreach (var t in this.times) if (e.OldTime < t.Time && e.NewTime >= t.Time) t.Go(); };
        helper.Events.GameLoop.UpdateTicked += this.OnTick;
        helper.Events.Input.ButtonPressed += this.OnButton;
        helper.Events.Player.Warped += (_, e) =>
        {
            if (!e.IsLocalPlayer) return;
            foreach (var t in this.leaves) if (e.OldLocation?.NameOrUniqueName == t.Name) t.Go();
            foreach (var t in this.entries) if (e.NewLocation.NameOrUniqueName == t.Place) t.Go();
        };
        helper.Events.Player.InventoryChanged += (_, e) =>
        {
            if (!e.IsLocalPlayer || !Context.IsWorldReady) return;
            var got = e.Added.Concat(e.QuantityChanged.Where(c => c.NewSize > c.OldSize).Select(c => c.Item)).Select(i => i.QualifiedItemId).ToHashSet();
            foreach (var t in this.gets) if (got.Contains(ItemRegistry.QualifyItemId(t.Name) ?? t.Name)) t.Go();
            foreach (var t in this.catches) if (Game1.player.UsingTool && Game1.player.CurrentTool is StardewValley.Tools.FishingRod && got.Contains(ItemRegistry.QualifyItemId(t.Name) ?? t.Name)) t.Go();
        };
        helper.Events.Display.MenuChanged += (_, e) => { if (e.NewMenu is DialogueBox { characterDialogue: { speaker: { } who } } && !this.speaking) foreach (var t in this.talks) if (who.Name == t.Name) t.Go(); };
        helper.Events.World.NpcListChanged += (_, e) => { if (!e.IsCurrentLocation) return; foreach (var dead in e.Removed.OfType<Monster>().Where(m => m.Health <= 0)) foreach (var t in this.kills) if (dead.Name == t.Name) t.Go(); };
    }

    /*********
    ** Triggers
    *********/
    private void OnDay(Action go) => this.dayStarts.Add(go);
    private void OnTime(int time, Action go) => this.times.Add((time, go));
    private void OnEvery(double seconds, Action go) => this.timers.Add((Math.Max(6, (int)(seconds * 60)), go));
    private void OnEnter(string place, Action go) => this.entries.Add((place, go));
    private void OnStep(string place, int x, int y, Action go) => this.steps.Add((place, new Point(x, y), go));
    private void OnClick(string place, int x, int y, Action go) => this.clicks.Add((place, new Point(x, y), go));
    private void OnUse(string item, bool spend, Action go) => this.uses.Add((item, spend, go));
    private void OnEat(string item, Action go) => this.meals.Add((item, go));
    private void OnGot(string item, Action go) => this.gets.Add((item, go));
    private void OnTalk(string person, Action go) => this.talks.Add((person, go));
    private void OnKill(string enemy, Action go) => this.kills.Add((enemy, go));
    private void OnLeave(string place, Action go) => this.leaves.Add((place, go));
    private void OnFish(string fish, Action go) => this.catches.Add((fish, go));
    private void OnQuest(string quest, Action go) => this.quests.Add((quest, go));
    private void OnKey(string key, Action go) { if (Enum.TryParse(key, true, out SButton button)) this.keys.Add((button, go)); else this.Monitor.Log($"There is no key called '{key}'.", LogLevel.Warn); }

    private void OnTick(object sender, UpdateTickedEventArgs e)
    {
        if (!Context.IsWorldReady) return;
        var jobs = this.running.Value;
        for (int i = jobs.Count - 1; i >= 0; i--)
        {
            var job = jobs[i];
            try { if (!job.Ready()) continue; if (job.Steps.MoveNext()) { job.Ready = job.Steps.Current; continue; } }
            catch (Exception ex) { this.Monitor.Log($"A blueprint stopped because something went wrong:\n{ex}", LogLevel.Error); }
            jobs.Remove(job);
        }
        if (Game1.player.isEating != this.eating.Value)
        {
            this.eating.Value = Game1.player.isEating;
            if (this.eating.Value && Game1.player.itemToEat is { } food) foreach (var t in this.meals) if (food.QualifiedItemId == (ItemRegistry.QualifyItemId(t.Name) ?? t.Name)) t.Go();
        }
        if (e.IsMultipleOf(15)) this.FollowQuests();
        if (!Context.IsPlayerFree) return;
        foreach (var t in this.timers) if (e.IsMultipleOf((uint)t.Ticks)) t.Go();
        var now = (Game1.currentLocation.NameOrUniqueName, Game1.player.TilePoint);
        if (now == this.last.Value) return;
        this.last.Value = now;
        foreach (var t in this.steps) if (t.Place == now.NameOrUniqueName && t.Tile == now.TilePoint) t.Go();
    }
    private void OnButton(object sender, ButtonPressedEventArgs e)
    {
        if (!Context.IsPlayerFree) return;
        foreach (var t in this.keys) if (t.Key == e.Button) t.Go();
        if (!e.Button.IsActionButton()) return;
        this.UseAt(e.Cursor.GrabTile.ToPoint(), () => this.Helper.Input.Suppress(e.Button));
    }
    private void UseAt(Point tile, Action handled)
    {
        var hit = this.clicks.Where(t => t.Place == Game1.currentLocation.NameOrUniqueName && t.Tile == tile).ToList();
        if (hit.Any()) { handled(); hit.ForEach(t => t.Go()); return; }
        // talking, gifts, doors and machines come first, as they do with the game's own items
        var where = Game1.currentLocation; if (where.isCharacterAtTile(tile.ToVector2()) != null || (where.objects.TryGetValue(tile.ToVector2(), out var thing) && !IsLitter(thing)) || where.isActionableTile(tile.X, tile.Y, Game1.player)) return;
        string held = Game1.player.CurrentItem?.QualifiedItemId;
        foreach (var t in this.uses.Where(t => held != null && held == (ItemRegistry.QualifyItemId(t.Item) ?? t.Item)).ToList()) { handled(); if (t.Spend) Game1.player.reduceActiveItemByOne(); t.Go(); }
    }

    /*********
    ** Quests
    *********/
    public class QuestReward { public string Quest { get; set; } public List<RewardItem> Items { get; set; } = new(); public string Person { get; set; } public int Points { get; set; } public string Letter { get; set; } }
    public class RewardItem { public string Id { get; set; } public int Count { get; set; } = 1; }
    private List<QuestReward> rewards;
    /// <summary>Notices when one of the player's quests is finished. The game drops finished quests at once, so this keeps hold of them.</summary>
    private void FollowQuests()
    {
        this.rewards ??= this.Helper.Data.ReadJsonFile<List<QuestReward>>("rewards.json") ?? new();
        var known = this.following.Value; string spaced = this.Base.Replace('_', ' ') + " ";
        foreach (var quest in Game1.player.questLog)
        {
            // the game reads "_" in an enemy's name as a space, which breaks quests about this mod's own enemies
            if (quest is StardewValley.Quests.SlayMonsterQuest hunt && hunt.monsterName.Value?.StartsWith(spaced) == true) { hunt.monsterName.Value = this.Base + "_" + hunt.monsterName.Value[spaced.Length..]; if (hunt.monster.Value != null) hunt.monster.Value.Name = hunt.monsterName.Value; }
            if (!quest.completed.Value && !known.Contains(quest)) known.Add(quest);
        }
        foreach (var quest in known.Where(q => q.completed.Value).ToList())
        {
            known.Remove(quest); string id = quest.id.Value; if (id == null) continue;
            Game1.player.mailReceived.Add($"{this.Uid}/quest/{id}");
            foreach (var r in this.rewards.Where(r => r.Quest == id))
            {
                var items = r.Items.Select(i => ItemRegistry.Create(i.Id, Math.Max(1, i.Count), allowNull: true)).Where(i => i != null).ToList(); if (items.Any()) this.Run(this.HandOver(items));
                if (r.Person != null && r.Points != 0) ChangeFriendship(r.Person, r.Points); if (!string.IsNullOrEmpty(r.Letter)) SendLetter(r.Letter);
            }
            foreach (var t in this.quests.Where(t => t.Name == id)) t.Go();
        }
        known.RemoveAll(q => !q.completed.Value && !Game1.player.questLog.Contains(q));
    }
    private IEnumerable<Func<bool>> HandOver(List<Item> items) { yield return () => Context.IsPlayerFree; Game1.player.addItemsByMenuIfNecessary(items); }
    private static void StartQuest(string quest) => Game1.player.addQuest(quest);
    private static void EndQuest(string quest) => Game1.player.completeQuest(quest);
    private static bool OnQuestNow(string quest) => Game1.player.hasQuest(quest);
    private bool FinishedQuest(string quest) => Game1.player.mailReceived.Contains($"{this.Uid}/quest/{quest}");

    /*********
    ** Running and waiting
    *********/
    private void Run(IEnumerable<Func<bool>> blueprint) => this.running.Value.Add(new Running { Steps = blueprint.GetEnumerator(), Ready = () => true });
    private static bool BoxClosed() => Game1.activeClickableMenu == null && !Game1.dialogueUp;
    private static bool Arrived() => !Game1.isWarping && Game1.locationRequest == null && !Game1.fadeToBlack;
    private static bool SceneOver() => Game1.CurrentEvent == null && !Game1.eventUp && Arrived();
    private static Func<bool> Seconds(double seconds) { double left = seconds * 60; return () => !Game1.shouldTimePass() && Game1.activeClickableMenu != null ? false : --left <= 0; }

    /*********
    ** Checks
    *********/
    private bool NotDoneYet(string id) => Game1.player.mailReceived.Add($"{this.Uid}/done/{id}");
    private bool NotDoneToday(string id) { string key = $"{this.Uid}/day/{id}", today = Game1.Date.TotalDays.ToString(); if (Game1.player.modData.TryGetValue(key, out string day) && day == today) return false; Game1.player.modData[key] = today; return true; }
    private static bool Chance(double percent) => Game1.random.NextDouble() * 100 < percent;
    private static bool SeasonIs(string season) => Game1.currentSeason == season;
    private static bool WeatherIs(string weather) => Game1.currentLocation.GetWeather().Weather == weather;
    private static bool DayIs(string day) => Game1.shortDayNameFromDayOfSeason(Game1.dayOfMonth) == day;
    private static bool TimeBetween(int from, int to) => Game1.timeOfDay >= from && Game1.timeOfDay < to;
    private static bool HasItem(string item, int count) => Game1.player.Items.CountId(item) >= count;
    private static bool HasMoney(int gold) => Game1.player.Money >= gold;
    private static bool HasHearts(string person, int hearts) => Game1.player.getFriendshipHeartLevelForNPC(person) >= hearts;
    private static bool PlayerIn(string place) => Game1.currentLocation.NameOrUniqueName == place;
    private static bool HasSkill(string skill, int level) => Game1.player.GetSkillLevel(Farmer.getSkillNumberFromName(skill.ToLower())) >= level;
    private bool Remembers(string flag) => Game1.player.mailReceived.Contains($"{this.Uid}/flag/{flag}");
    private static bool GameCheck(string query) => GameStateQuery.CheckConditions(query);

    /*********
    ** Actions
    *********/
    private bool speaking;
    private class Question { public bool Ready, First; }
    private static void ShowMessage(string text) => Game1.drawObjectDialogue(text);
    private static void ShowNotice(string text) => Game1.addHUDMessage(new HUDMessage(text) { noIcon = true });
    private void Speak(string person, string text)
    {
        if (Game1.getCharacterFromName(person) is not { } npc) { ShowMessage(text); return; }
        this.speaking = true; try { Game1.DrawDialogue(new Dialogue(npc, null, text)); } finally { this.Helper.Events.GameLoop.UpdateTicked += this.StopSpeaking; }
    }
    private void StopSpeaking(object sender, UpdateTickedEventArgs e) { if (Game1.activeClickableMenu is DialogueBox) return; this.speaking = false; this.Helper.Events.GameLoop.UpdateTicked -= this.StopSpeaking; }
    private static Question Ask(string text, string first, string second)
    {
        var q = new Question();
        Game1.currentLocation.createQuestionDialogue(text, new[] { new Response("first", first), new Response("second", second) }, (_, key) => { q.First = key == "first"; q.Ready = true; });
        return q;
    }
    private static void GiveItem(string item, int count) { if (ItemRegistry.Create(item, Math.Max(1, count), allowNull: true) is { } made) Game1.player.addItemByMenuIfNecessary(made); }
    private static void TakeItem(string item, int count) => Game1.player.Items.ReduceId(item, count);
    private static void ChangeMoney(int gold) { if (gold > 0) Game1.playSound("purchase"); Game1.player.Money = Math.Max(0, Game1.player.Money + gold); }
    private static void Heal(int health, int energy) { Game1.player.health = Math.Clamp(Game1.player.health + health, 1, Game1.player.maxHealth); Game1.player.Stamina = Math.Clamp(Game1.player.Stamina + energy, 1, Game1.player.MaxStamina); }
    private void Boost(string kind, double amount, double seconds)
    {
        var effects = new BuffEffects();
        (kind switch { "Luck" => effects.LuckLevel, "Attack" => effects.Attack, "Defense" => effects.Defense, "Farming" => effects.FarmingLevel, "Fishing" => effects.FishingLevel, "Mining" => effects.MiningLevel, "Foraging" => effects.ForagingLevel, "Magnetism" => effects.MagneticRadius, _ => effects.Speed }).Value = (float)amount;
        Game1.player.applyBuff(new Buff($"{this.Uid}/{kind}", this.ModManifest.Name, this.ModManifest.Name, (int)(seconds * 1000), effects: effects, displayName: $"{kind} {(amount < 0 ? "" : "+")}{amount}"));
    }
    private static void MovePlayer(string place, int x, int y) { if (place == Game1.currentLocation.NameOrUniqueName) Game1.player.setTileLocation(new Vector2(x, y)); else Game1.warpFarmer(place, x, y, false); }
    private static void ChangeFriendship(string person, int points) { if (Game1.getCharacterFromName(person) is { } npc) Game1.player.changeFriendship(points, npc); }
    private static void SendLetter(string letter) => Game1.addMailForTomorrow(letter);
    private void PlayCutscene(string scene)
    {
        // written as "Town/some id"
        int cut = scene.IndexOf('/'); if (cut < 0) return; string place = scene[..cut], id = scene[(cut + 1)..];
        GameLocation from = Game1.currentLocation; Point stood = Game1.player.TilePoint;
        void Start()
        {
            if (!Game1.content.Load<Dictionary<string, string>>($"Data/Events/{place}").TryGetValueByEventId(id, out string script)) { this.Monitor.Log($"The cutscene '{scene}' doesn't exist.", LogLevel.Warn); return; }
            var playing = new Event(script, $"Data/Events/{place}", id); Game1.currentLocation.startEvent(playing);
            // afterwards, take the player back to where they were, unless the scene says how it ends
            if (from.NameOrUniqueName == place || !script.TrimEnd('/', ' ', '\n').EndsWith("/end")) return;
            playing.exitLocation = Game1.getLocationRequest(from.NameOrUniqueName, from.isStructure.Value); playing.exitLocation.OnWarp += () => Game1.player.setTileLocation(new Vector2(stood.X, stood.Y));
        }
        if (Game1.currentLocation.NameOrUniqueName == place) { Start(); return; }
        var way = Game1.getLocationRequest(place); way.OnLoad += Start; Game1.warpFarmer(way, 8, 8, 2);
    }
    private static void DropItem(string item, string place, int x, int y) { if (Game1.getLocationFromName(place) is { } where && ItemRegistry.Create(item, allowNull: true) is { } made) Game1.createItemDebris(made, new Vector2(x, y) * 64f, -1, where); }
    private static void ClearTile(string place, int x, int y) { if (Game1.getLocationFromName(place) is not { } where) return; foreach (var layer in where.Map.Layers.Where(l => l.Id.StartsWith("Buildings") || l.Id.StartsWith("Front")).Select(l => l.Id).ToList()) if (where.Map.GetLayer(layer).Tiles[x, y] != null) where.removeMapTile(x, y, layer); }
    private static void Explode(string place, int x, int y, int size) { if (Game1.getLocationFromName(place) is { } where) { where.playSound("explosion"); where.explode(new Vector2(x, y), size, Game1.player); } }
    private static void SetWeather(string weather) { if (Context.IsMainPlayer) Game1.weatherForTomorrow = Game1.getWeatherModificationsForDate(new WorldDate(Game1.Date) { TotalDays = Game1.Date.TotalDays + 1 }, weather); }
    private static void LearnRecipe(string recipe) { if (CraftingRecipe.cookingRecipes.ContainsKey(recipe)) Game1.player.cookingRecipes.TryAdd(recipe, 0); else Game1.player.craftingRecipes.TryAdd(recipe, 0); }
    private static void GiveExperience(string skill, int points) => Game1.player.gainExperience(Farmer.getSkillNumberFromName(skill.ToLower()), points);
    private void OpenShop(string shop) { if (!Utility.TryOpenShopMenu(shop, "AnyOrNone")) this.Monitor.Log($"The shop '{shop}' could not be opened.", LogLevel.Warn); }
    private static void ChangeMusic(string music) => Game1.changeMusicTrack(music);
    private static void PlaySound(string sound) => Game1.playSound(sound);
    private void Remember(string flag) => Game1.player.mailReceived.Add($"{this.Uid}/flag/{flag}");
    private void Forget(string flag) => Game1.player.mailReceived.Remove($"{this.Uid}/flag/{flag}");

    /*********
    ** Enemies and placed things
    *********/
    public class PlacedThing { public string Id { get; set; } public string Location { get; set; } public int X { get; set; } public int Y { get; set; } public string Kind { get; set; } public string Ref { get; set; } public string Mode { get; set; } public int Count { get; set; } = 1; }
    private string EnemyMark => $"{this.Uid}/enemy";

    private Monster MakeEnemy(string name, Vector2 tile)
    {
        bool custom = EnemyKinds.TryGetValue(name, out string original);
        var enemy = MakeOriginal(custom ? original : name, tile * 64f);
        if (custom)
        {
            enemy.Name = name;
            typeof(Monster).GetMethod("parseMonsterInfo", BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(enemy, new object[] { name });
            string look = $"Characters\\Monsters\\{name}"; var frame = enemy.Sprite; if (Game1.content.DoesAssetExist<Microsoft.Xna.Framework.Graphics.Texture2D>(look)) { frame.textureName.Value = look; frame.UpdateSourceRect(); } // otherwise it keeps the original's looks
            if (enemy is GreenSlime slime) slime.color.Value = Color.White;
            if (enemy is BigSlime big) big.c.Value = Color.White;
        }
        enemy.modData[this.EnemyMark] = "T";
        return enemy;
    }
    private void SpawnEnemies(string name, int count, string place, int x, int y)
    {
        if (Game1.getLocationFromName(place) is not { } where) return;
        var center = new Vector2(x, y); int made = 0;
        foreach (var tile in Around(center, 5)) { if (made >= count) break; if (!where.isTileOnMap(tile) || !where.isTilePassable(new xTile.Dimensions.Location((int)tile.X, (int)tile.Y), Game1.viewport) || (made > 0 && where.IsTileOccupiedBy(tile))) continue; where.addCharacter(this.MakeEnemy(name, tile)); made++; }
    }
    private static IEnumerable<Vector2> Around(Vector2 center, int reach) => Enumerable.Range(-reach, reach * 2 + 1).SelectMany(dx => Enumerable.Range(-reach, reach * 2 + 1).Select(dy => new Vector2(dx, dy))).OrderBy(d => d.LengthSquared()).Select(d => center + d);
    /// <summary>Enemies last for the day, so nothing of theirs is written into the save.</summary>
    private void RemoveEnemies() { if (Context.IsMainPlayer) Utility.ForEachLocation(where => { where.characters.RemoveWhere(c => c.modData.ContainsKey(this.EnemyMark)); return true; }); }

    private void PlaceThings()
    {
        if (!Context.IsMainPlayer) return;
        this.RemoveEnemies();
        foreach (var t in this.Helper.Data.ReadJsonFile<List<PlacedThing>>("placed.json") ?? new())
        {
            try
            {
                if (Game1.getLocationFromName(t.Location) is not { } where) { this.Monitor.Log($"There is no place called '{t.Location}'.", LogLevel.Warn); continue; }
                if (t.Kind == "monster") { this.SpawnEnemies(t.Ref, t.Count, t.Location, t.X, t.Y); continue; }
                string done = $"{this.Uid}/placed/{t.Id}"; var tile = new Vector2(t.X, t.Y);
                if (((t.Mode != "daily" || t.Ref.StartsWith("(F)")) && where.modData.ContainsKey(done)) || (where.objects.TryGetValue(tile, out var there) && !IsLitter(there))) continue;
                where.objects.Remove(tile);
                if (this.PlaceItem(where, tile, t)) where.modData[done] = "T";
            }
            catch (Exception ex) { this.Monitor.Log($"Couldn't place {t.Ref} in {t.Location}: {ex}", LogLevel.Error); }
        }
    }
    /// <summary>Weeds, stones and twigs, which the game scatters at random.</summary>
    private static bool IsLitter(SObject thing) => thing.IsWeeds() || thing.IsTwig() || thing.IsBreakableStone();
    private bool PlaceItem(GameLocation where, Vector2 tile, PlacedThing t)
    {
        var item = ItemRegistry.Create(t.Ref, Math.Max(1, t.Count), allowNull: true);
        if (item == null) { this.Monitor.Log($"There is no item called '{t.Ref}'.", LogLevel.Warn); return false; }
        if (item is Furniture furniture && t.Mode != "chest") { furniture.TileLocation = tile; where.furniture.Add(furniture); return true; }
        if (t.Mode == "chest" || item is not SObject thing) { where.objects[tile] = new Chest(new List<Item> { item }, tile); return true; }
        if (t.Mode == "fixed")
        {
            if (thing.IsFenceItem()) { where.objects[tile] = new Fence(tile, thing.ItemId, thing.ItemId == "325"); return true; }
            if (thing.QualifiedItemId == "(BC)130") { where.objects[tile] = new Chest(true, tile); return true; }
            thing.Stack = 1; thing.TileLocation = tile; thing.Fragility = 2; where.objects[tile] = thing; return true;
        }
        thing.IsSpawnedObject = true; thing.CanBeGrabbed = true; thing.TileLocation = tile; where.objects[tile] = thing; return true;
    }
}

internal static class EventLookup
{
    /// <summary>Finds a cutscene by its ID, ignoring the conditions written after it.</summary>
    public static bool TryGetValueByEventId(this Dictionary<string, string> scenes, string id, out string script)
    {
        foreach (var pair in scenes) if (pair.Key == id || pair.Key.StartsWith(id + "/")) { script = pair.Value; return true; }
        script = null; return false;
    }
}
