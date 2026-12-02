# Bedrock notes

Field-verified facts about Minecraft Bedrock add-ons that were expensive to work
out, several of which contradict the official documentation. Where this file and
`learn.microsoft.com` disagree, **this file wins** — the pages involved are
demonstrably stale, and this repository has already been bitten by one of them.

Everything here was verified in a real pack on a real world unless a line says
otherwise. Items marked **UNVERIFIED** are informed guesses that have not been
tested; treat them as leads, not facts, and update this file once they are
settled either way.

Much of it concerns script packs. The repository has two, and both were built
against these notes rather than against the documentation.

---

## Documentation known to be stale

| Page | What it gets wrong |
| --- | --- |
| `vanillabehaviorpack_snippets/entities/*` | Serves entity files years out of date under a `view=minecraft-bedrock-stable` URL. Observed: `villager_v2.json` at 2,514 lines / `format_version` 1.19.0 when the real file was 4,345 lines / 1.26.20. |
| Manifest reference, `settings` block | Still calls pack settings "experimental / preview builds". They are stable — see below. |
| Custom-settings article, `getPackSettings()` | Still calls it "in Beta". It is stable as of `@minecraft/server` 2.8.0. |

The last two were written against preview 1.21.110 and never revised.

**Source of truth for vanilla files is Mojang's `bedrock-samples` repository:**

```
https://raw.githubusercontent.com/Mojang/bedrock-samples/main/<path>
```

Take `min_engine_version` from that repo's own `behavior_pack/manifest.json`
rather than inferring it from the marketing version. Release names moved to a
calendar style (26.40, 26.45) while the engine version kept its `1.` prefix,
and **the two numbers do not track each other** — the marketing number is a
drop number, the engine number rounds down to a ten:

| Marketing name | Engine | `bedrock-samples` tag |
| --- | --- | --- |
| 26.45 | `1.26.40` | `v1.26.40.05` |
| 26.51 | `1.26.50` | `v1.26.50.4` |

So never guess the engine version from the name on the launcher. Two traps in
that table: the patch field is **zero-padded in some tags and not others**
(`v1.26.40.05` but `v1.26.50.4`), so a constructed tag URL can 404 on a release
that exists; and `version.json` at the repo root gives `latest` directly, which
is the reliable way in.

**Raising `min_engine_version` to match the newest release is almost always
wrong.** It is a floor, not a statement of currency: raising it drops every
player still on an older build and buys nothing. Raise it only when the add-on
actually uses something that release introduced. The same reasoning as pinning
the lowest script module version that works.

Vanilla JSON is **not strict JSON** — it carries `//` comments, some trailing a
value on the same line — so strip comments before parsing with a strict reader.

---

## Pack settings need no experimental toggle

A behaviour pack can have a native settings screen, reached by a gear icon
beside the pack in the world's Behaviour Packs list. Verified working on latest
stable with **no experiments enabled**.

Requirements:

- `"format_version": 3` in the manifest. In v3 **every** version field becomes a
  SemVer *string* (`"1.2.0"`, not `[1, 2, 0]`), and `metadata.authors` is
  required.
- A top-level `"settings": [...]` array, **1 to 50 controls** (`minItems`/
  `maxItems` in the schema). There are exactly **five** types, per `SettingType`
  in Mojang's `metadata/json_schemas/client_server/packaging/3.0.0`:

  | Type | Value shape |
  | --- | --- |
  | `label` | read-only text; supports `§` codes — use these to explain a setting |
  | `toggle` | `default` is a **boolean** |
  | `slider` | `default`, `min`, `max`, `step` are **floats** |
  | `dropdown` | `default` is a **string**; `options` are `{name, text}` |
  | `multiselect` | **`defaults`** — plural, an **array**, not `default` |

  Every control but `label` needs a namespaced `"name"` such as `"mypack:thing"`.
  `multiselect` taking `defaults` rather than `default` is the easy one to get
  wrong, and a schema-valid manifest is the only thing that gets a gear icon.
- `min_engine_version` `"1.26.30"` and `@minecraft/server` `"2.8.0"`.

Read them with `world.getPackSettings()`, which returns a plain object keyed by
those names.

Two facts settle the no-experiment question:

1. Microsoft's own `configurable_packs` sample (in `microsoft/minecraft-samples`)
   declares no `capabilities` section at all. The feature is gated purely on
   `format_version` 3.
2. `world.getPackSettings()` was promoted from beta to **stable** in
   `@minecraft/server` 2.8.0, shipped with Bedrock 1.26.30.

**Caveat:** there is no stable change event yet. `PackSettingChangeAfterEvent`
appears only in `@minecraft/server-bindings` **2.11.0-beta**, and is absent from
stable 2.8.0 and 2.10.0 — so read settings once at load. Edits apply on the next
world load.

Confirmed twice, by two independently built packs: the gear icon appears on
latest stable with no experiment enabled, and achievements stay enabled.

---

## Where pack settings persist

```
worlds/<level-name>/world_behavior_pack_settings.json
```

```json
{
  "format_version": "1.21.100",
  "minecraft:pack_settings": {
    "settings": [
      { "pack_id": "<HEADER uuid>", "values": { "mypack:thing": "value" } }
    ]
  }
}
```

- Sits beside `world_behavior_packs.json`, and stores only values **changed from
  their default**.
- The game creates it the first time a setting is changed, so on a server you may
  have to write it by hand.
- This is the file the gear icon writes, so hand-editing is exactly equivalent.
- **Prefer it over editing `default` values in the pack's `manifest.json`.** Both
  work, but the manifest belongs to the pack and is overwritten on every pack
  update, while this file belongs to the world and survives.

The useful consequence: scripts have no filesystem access and cannot open a file,
but the *game* reads this one and hands it back through `getPackSettings()`. It
therefore works as a config file with the script doing no I/O at all.

---

## Do not use `@minecraft/server-admin` for configuration

`config/<module-uuid>/variables.json` with `variables.get()` is the "official"
BDS configuration route, and `/reloadconfig` even re-reads it live. Avoid it
anyway unless you are BDS-only: the module is pre-release, requires the Beta APIs
experiment, and per its own documentation "cannot be used on Minecraft clients or
within Minecraft Realms".

---

## Packs are copied into worlds — the unremovable-pack trap

Applying a behaviour pack **copies** it to `<world>/behavior_packs/<Name>/`,
independent of the global pack library. Three consequences, all of which present
as confusing bugs:

- **Settings → Storage → Behaviour Packs manages only the global library**, so a
  world-local leftover cannot be removed through the UI at all. It still appears
  under Edit World → Behaviour Packs.
- **A world keeps running its embedded copy**, so re-importing a newer `.mcpack`
  does not update a world that already has an older one. This presents as "I
  can't get rid of the old version".
- **`worlds/<id>/world_behavior_pack_history.json` lists every pack ever
  applied.** Delete the folder without clearing this and you get a ghost row
  reading "This pack is missing!".

Full manual removal is all three of:

1. delete `<world>/behavior_packs/<Name>/`
2. remove the entry from `world_behavior_pack_history.json`
3. remove the entry from `world_behavior_pack_settings.json`

---

## Time and clock gotchas (`@minecraft/server`)

- `world.setTimeOfDay(0)` moves the clock **backwards within the same day** and
  does not increment the day counter. To advance to dawn, clamp to `23999` and
  let the game's own tick roll it over. Verify with `/time query day`.
- **Exception:** with `doDayLightCycle` off there is no tick to hand off to, so
  `23999` would strand the world one tick short of dawn forever. Go to `0` in
  that case.
- Beds become usable around tick **12542**. The wiki documents Java's window
  (12523–23477 clear, 12002–23998 rain) and does not break Bedrock out
  separately, so treat the boundary as a tunable constant and confirm in game.
- When fast-forwarding time, pace it by **duration, not by a fixed
  ticks-per-tick rate**. A fixed rate makes the wait scale with the size of the
  skip, so the player skipping the most waits longest.

---

## `playersSleepingPercentage`

- Settable from script: `world.gameRules.playersSleepingPercentage = N`. No
  `/gamerule` command and no `runCommand` needed.
- Any value **above 100** makes the night unskippable — but the client renders
  that as *"The 'Skip night by sleeping' setting is turned off. Turn it on under
  advanced settings in edit world."* on the bed screen, which tells players to
  undo your pack. Do not pin it above 100 as a background state.
- Vanilla skips the night when every player **in the Overworld** is asleep.
  Players in the Nether or the End cannot sleep, so that condition already means
  "everyone who could sleep did" — often the behaviour you want rather than
  something to fight.

---

## A script pack's module type is `script`, not `data`

A behaviour pack that ships only scripts declares:

```json
"modules": [
  {
    "type": "script",
    "language": "javascript",
    "uuid": "...",
    "version": "1.2.0",
    "entry": "scripts/main.js"
  }
]
```

`type` is `"script"` and there is no `data` module alongside it. A behaviour pack
does not need one. Changing it to `"data"` to satisfy a validator stops it being
a script module and the pack silently does nothing.

The pack **folder** is what decides whether something is a behaviour or a
resource pack; the module type describes what is inside it. This repository's
tooling originally conflated the two and rejected the first script pack outright
— see the `ALLOWED_MODULE_TYPES` tables in `scripts/check_repo.py`,
`scripts/build_addon.py` and `scripts/gen_catalog.py`.

---

## Explosions (`@minecraft/server`)

- **`setImpactedBlocks([])` suppresses block destruction without cancelling the
  explosion.** Damage, knockback, sound and particles all survive; only the
  blocks and their partial drops go. `cancel` is a genuinely separate property,
  so emptying the list is the way to keep an explosion that harms entities but
  leaves the terrain alone.
- **Bedrock has no `mobExplosionDropDecay` game rule.** It is Java-only, so mob
  explosions are the only blasts that still lose a fraction of their blocks.
  `tntExplosionDropDecay` exists and already defaults to `false`, which is why
  TNT needs no help.
- **`beforeEvents.entityHurt` is stable in `@minecraft/server` 2.8.0 and
  cancellable**, with engine-side filters for damage cause and entity type.
  **UNVERIFIED in game:** that a dropped item entity reports explosion damage
  through it, so that `cancel = true` keeps the item alive.
  `creeper-drop-all`'s "Protect dropped items" setting depends on it; see its
  TESTING.md T16 and replace this line with the result.
- **Every before-event in a tick fires before any `system.run` callback.** Two
  explosions in the same tick each snapshot the shared region while it is still
  intact, so anything derived from the blocks has to track ownership across the
  whole tick rather than per explosion, or overlapping blasts duplicate it.

---

## Block drops and containers

- **`generateLootFromBlockPermutation` distinguishes `undefined` from `[]`, and
  the difference matters.** `undefined` means the tool was insufficient; `[]`
  means the tool was fine and the table rolled nothing. Bare-handed leaves
  legitimately return `[]` about 95% of the time. Code that escalates through a
  tool ladder must escalate only on `undefined` — treating `[]` as "try a better
  tool" walks past pickaxe and shovel to shears, which returns the leaf *block*
  instead of a sapling. The same fact is useful on purpose: passing shears
  to `generateLootFromBlockPermutation` is how you get a leaf back as a placeable
  block rather than a sapling roll, which is what `creeper-drop-all`'s
  "Drop leaf blocks" setting does — as a short-circuit for leaves alone, never as
  a rung in a ladder.
- **A block's loot table can depend on a block state, so snapshot the
  permutation and not the type id.** `minecraft:shelf_mushroom` (1.26.40, the
  bracket fungus on poplars) carries a `growth` state and points at a different
  table per stage: `shelf_mushroom_growth_0` drops one, `growth_1` drops two.
  Code that stores `perm.type.id` and re-resolves a permutation later silently
  loses the second mushroom on every grown one. Verified in game 2026-09-16.
- **Some blocks keep their identity in BLOCK ENTITY data, where a permutation
  cannot reach it.** `minecraft:bed` is one id whose only states are `direction`,
  `head_piece_bit` and `occupied_bit` — the colour is not a block state at all.
  So `generateLootFromBlockPermutation` is colour-blind for beds, and every bed
  comes back the same colour. Banners (colour and patterns) and decorated pots
  (sherds) are the same shape; wool and shulker boxes flattened to one id per
  colour and are fine. The escape hatch is **`Block.getItemStack(amount, true)`**
  — `withData` carries it across, and the call is legal in
  **restricted execution**, so it works inside a before-event where the block
  still exists. Use it only for blocks that genuinely drop themselves:
  getItemStack returns the block AS AN ITEM, so stone gives stone rather than
  cobblestone. Note also that Bedrock keeps **one** `minecraft:bed` item id, so
  the colour never appears in `typeId` — compare with `isStackableWith`, or two
  colours will merge into one stack.
- **A double chest reports the same merged 54-slot container from both halves.**
  Reading the inventory once per half duplicates the contents; read it once per
  chest, not once per block.
- **Mojang adds leaf block ids in ordinary minor releases, so match the
  substring `leaves`, never a hardcoded list.** 1.26.30 had 11; 1.26.40 added
  three poplars (`orange_`, `red_`, `yellow_poplar_leaves`) for 14; 1.26.50
  added none. Checked against the full 1,463-block palette in
  `metadata/vanilladata_modules/mojang-blocks.json`, `leaves` matches all 14 and
  nothing else. Note the near-misses it correctly skips: `leaf_litter`,
  `big_dripleaf` and `small_dripleaf_block` are spelled `leaf`, and none of them
  is canopy.

---

## Dropped items (`@minecraft/server`)

- **No stable API reads or resets a dropped item's five-minute despawn timer,
  but swapping the item entity for a copy starts a fresh one.** Spawn
  `dimension.spawnItem(entity.getComponent("minecraft:item").itemStack, location)`,
  then `remove()` the original in the same script call, before the game gets a
  tick to merge them. The copy is identical: armour trim, enchantments,
  durability and custom name all carry across, including the parts no script
  API exposes, such as the trim. Repeating the swap every four minutes kept
  items on the ground indefinitely, and across a save and reload. Verified in
  game 2026-10-20 with `never-lost`.
- **`getComponent("minecraft:enchantable").hasEnchantment("mending")` sees the
  stored enchantment on an enchanted book**, not only on tools and armour, so
  one check covers both. Verified in game 2026-10-20 with `never-lost`.

---

## Experience (`@minecraft/server`)

Verified in game 2026-10-02, from the `[debug]` lines of a Bottles of XP test
build, which printed what the game reported after every change it made.

- **Bedrock's experience curve is vanilla's.** Points to go from level L to L+1
  are 2L+7 for levels 0-15, 5L-38 for 16-30, and 9L-158 from 31. The bar sizes
  read at levels 0, 1, 2, 3, 13, 18, 25 and 29 were 7, 9, 11, 13, 33, 52, 87 and
  107, every one on the formula.
- **`totalXpNeededForNextLevel` is the size of the current level's bar**, not
  the running total to reach the next level. `xpEarnedAtCurrentLevel` is whole
  points into that bar.
- **`getTotalXp()` is the player's total in points.** It matched the bars below
  the current level plus progress in every reading.
- **Reads see `addExperience` and `addLevels` at once**, in the same tick, so a
  script can check a change on the next line.
- **To set an exact total, empty the bar, change whole levels, then add the
  rest:** `addExperience(-progress)`, `addLevels(targetLevel - level)`,
  `addExperience(remainder)`. It landed exactly every time, including from 1,379
  points to 931 across several levels in one go. Emptying the bar first also
  sidesteps what `addLevels` does to progress part-way through a bar, which is
  still unknown.
- **UNVERIFIED: a negative `addExperience` larger than the current progress is
  reported to stop at the bottom of the level** instead of crossing it (Mojang
  bugs MCPE-184867 and MCPE-177737, seen only in search results). The method
  above never asks it to, so it has not been tested either way.

---

## Reacting to a craft (`@minecraft/server`)

- **There is no stable "player crafted" event.** `PlayerCraftRecipeAfterEvent`
  exists only in the 26.60 preview, as beta. A stable pack can make a recipe's
  result a placeholder item and act when it arrives, through
  `playerInventoryItemChange` filtered with `includeItems` to the placeholder.
  Verified in game: it fires when the crafted item lands in a slot, including a
  whole shift-clicked stack.
- **Until it lands, the crafted item is on the cursor, and the cursor is not part
  of the inventory container.** `PlayerCursorInventoryComponent` can read the
  cursor and `clear()` it but has no setter, so a held placeholder cannot be
  swapped for the real item. Both consequences were seen in game: a held
  placeholder will not merge onto a stack of the real item, and one dropped from
  the cursor stays a placeholder on the ground for anyone to pick up.
- **`entitySpawn` reports an item dropped from the cursor**, and the item can be
  replaced from there: check `typeId === "minecraft:item"`, read
  `getComponent("minecraft:item").itemStack`, then `remove()` it and
  `spawnItem` something else in its place. Verified in game 2026-10-02 -
  Bottles of XP turns a dropped placeholder back into its ingredient this way.
- **`blockContainerOpened` arrives before the player can take anything out.**
  Items changed in that event are already changed when the chest's screen shows:
  placeholders put in a chest with `/replaceitem` showed as their ingredients.
  Verified in game 2026-10-02 with Bottles of XP. `entityContainerOpened` (a
  chest minecart, say) follows the same pattern but has not been run.
- **A pack's item can wear a vanilla block's own 3D icon.** Give it
  `minecraft:block_placer` naming the block, and no `minecraft:icon`. Microsoft
  documents this from 1.21.50 with no toggle, and Mojang's own `shelf_mushroom`
  item does exactly that in 1.26.50. `minecraft:icon` cannot do it: the vanilla
  item atlas has no flat picture of most blocks - gilded blackstone, for one -
  only the block textures. Verified in game 2026-10-02: a Bottles of XP test
  build's packing placeholder showed as a gilded blackstone block in the
  crafting output, with its own name in the tooltip.
- **One bad line makes Bedrock drop a whole `.mcfunction`.** The function then
  reports "function not found" rather than running the lines that were fine.
  Seen 2026-10-13: `stonecutter-decompression`'s test kit said `give @s
  stonecutter 1`, but the stonecutter's item id is **`stonecutter_block`**
  (`minecraft:stonecutter` does not exist). Check every id in a function
  against `mojang-items.json`.
- **A shapeless recipe tagged only `stonecutter` appears in the stonecutter
  and nowhere else.** One ingredient, a `result` with a `count` above 1, and
  the single tag `stonecutter` is enough. Vanilla's own stonecutter recipes
  have the same shape. It stays out of both the 2x2 grid and the crafting
  table. Verified in game 2026-10-13 with all 18 `stonecutter-decompression`
  recipes.
- **A recipe tagged only `crafting_table` also works in the 2x2 inventory grid**
  if it fits there. No other tag is needed. Verified in game 2026-10-02 with
  Bottles of XP's one-item shapeless recipes.
- **UNVERIFIED: whether `Entity.remove()` makes an entity invalid at once or at
  the end of the tick, and whether a chunk load is reported by `entitySpawn`
  (cause `Loaded`) as well as by `entityLoad`.** Between them those could make
  one item turn into two, so Bottles of XP remembers the ids it has handled
  rather than trusting `isValid`.

---

## Difficulty does not seem to scale mob melee damage

**UNVERIFIED**, but on documentary evidence rather than a hunch, and with a
falsifiable prediction below. The claim: in Bedrock, a mob's melee damage is the
same on Easy, Normal and Hard. What difficulty changes is status effects,
attack behaviour and spawning — not damage per hit.

Three things point at it, weakest first:

1. **`minecraft:attack` has no difficulty field.** Its entire surface, per
   `metadata/doc_modules/entities.json`, is `damage`, `effect_name`,
   `effect_amplifier`, `effect_duration`. There is nothing difficulty-shaped to
   set.
2. **No hostile mob varies its damage.** Twenty checked at 1.26.50; every one
   declares a single `damage`. Slime and magma cube declare three, but those are
   the small/medium/large size variants, not difficulty.
3. **The cave spider is the clincher.** It is the one vanilla mob that branches
   all three ways, and it swaps a component group per difficulty — so Mojang had
   exactly the mechanism needed to vary damage, and did not use it:

   | Component group | `damage` | `effect_duration` (poison) |
   | --- | --- | --- |
   | `minecraft:spider_poison_easy` | **2** | 0s |
   | `minecraft:spider_poison_normal` | **2** | 7s |
   | `minecraft:spider_poison_hard` | **2** | 15s |

   Three hand-written groups, damage identical in all of them. That is not what
   you write if damage scales.

**What difficulty does change, from the same files:**

- **Status effect durations** — the cave spider poison above is the clearest case.
- **Attack behaviour** — `skeleton.json` filters on `is_difficulty` to swap in a
  faster `minecraft:behavior.ranged_attack` group on Hard. Hard is harder through
  rate of fire, not damage per arrow.
- Hostile spawning (Peaceful), and hunger/starvation thresholds.

**Melee damage at 1.26.50**, for anyone tuning against it: zombie 3, husk 3,
drowned 3, creeper 3, spider 2, cave spider 2, pillager 3, bogged 3, stray 3,
wither skeleton 4, magma cube 3/4/6, piglin 5, blaze 6, enderman 7, vindicator 8,
hoglin 3–9, ravager 12, warden 30.

**The test that settles it.** Unarmoured, take one zombie hit on Easy, then one
on Hard. **The prediction is the same number both times.** A specific prediction
rather than "measure the ratio", so it either confirms or refutes cleanly.

**Two gaps this does not cover.** An engine-side multiplier applied on top of the
data value cannot be ruled out from files alone — only the test above can do
that. And this is melee only: **explosion** damage may be handled separately, and
creeper blasts were not checked.

> The practical consequence: an add-on offering a per-player "Easy" mode cannot
> reproduce vanilla Easy by scaling damage, because vanilla Easy does not appear
> to scale it. Expose a plain percentage instead, and name it for what it does.

---

## Villagers (`@minecraft/server`)

- **A villager's job is `minecraft:variant`, not `minecraft:mark_variant`.** In
  vanilla `villager_v2.json`, `mark_variant` is the biome skin (desert 1, snow 4,
  and so on). The profession component groups set `variant`: 0 unskilled,
  1 farmer, 2 fisherman, 3 shepherd, 4 fletcher, 5 librarian, 6 cartographer,
  7 cleric, 8 armorer, 9 weaponsmith, 10 toolsmith, 11 butcher,
  12 leatherworker, 13 mason, 14 nitwit. Read from the 1.26.20 file shipped in
  `no-witch-conversion`, not checked in game.
- **Breeding food lives in the 8-slot inventory, and willingness is not in the
  JSON.** `minecraft:shareables` asks for 3 bread or 12 of carrot, potato or
  beetroot (`want_amount`), which works out to bread being worth 4 crops. Only
  the item stacks are visible to a script. Willingness, trades and trade tier
  are not exposed on stable.
- **The farmer's shareables turn wheat into bread** (`craft_into`, wheat
  `want_amount` 45). They also pick up wheat seeds and beetroot seeds
  (`pickup_only`), which is why a farm farmer is "locked" by filling all eight
  slots with one plantable item.
- **No API says which bed or workstation a villager has claimed, not even an
  experimental one.** Stable `EntityComponentTypes` has no dweller or POI
  component. The experimental `PoiBlockManager` (needs the "Poi" experiment)
  returns `PoiBlockInstance { position, type, tickets }`. That says whether a
  block is claimed, never by whom.
- **The workstation link can be observed instead.** Every work goal in
  `villager_v2.json` (`work_composter` for farmers, and `behavior.work` for the
  others) has `on_arrival` → `minecraft:resupply_trades`.
  `world.afterEvents.dataDrivenEntityTrigger` reports that event with the
  villager, and the job block next to it at that moment is its own.
  `villager-inspector` learns links this way. **UNVERIFIED in game**: that
  the event fires at the job site and not some distance short of it. The pack
  searches 2 blocks around.
- **UNVERIFIED: whether `Entity.isSleeping` reports villagers.** It is on the
  base `Entity`, but the only verified use is players. `villager-inspector`
  also records a bed when a villager is on the same bed block in two scans,
  two seconds apart, at night.
- **UNVERIFIED: bed `direction` is 0 south, 1 west, 2 north, 3 east, pointing
  from foot to head.** `villager-inspector` uses it to file both halves of a bed
  under the head. It checks the partner really is the other half, and falls
  back to the block itself if not.
- **UNVERIFIED: a name tag used on a composter seems invisible to scripts.**
  `villager-inspector` tried naming a villager by using a renamed name tag on
  its linked bed or workstation. It listened on
  `beforeEvents.playerInteractWithBlock`, `afterEvents.playerInteractWithBlock`
  and `afterEvents.itemUse`. In game none of them got past "held item is
  `minecraft:name_tag` with a `nameTag`, block is a bed or job block". No
  error was logged either. So either the click is not reported, or an anvil
  name is not exposed as `ItemStack.nameTag`. The feature was dropped. Log
  what each event actually delivers before trying again.
- **UNVERIFIED: whether a script can read a villager's inventory.**
  The entity declares `"inventory_size": 8, "private": true`. The stable
  `EntityInventoryComponent.private` doc says only "will not drop its inventory
  on death", so `container.getItem()` is expected to work. If it does not,
  `villager-inspector` shows nothing at all. Confirm with that pack and replace
  this line with the result.

---

## Biomes (`@minecraft/server`)

- **Bedrock biome ids are mostly pre-1.18 names.** `minecraft:hell` is Nether
  Wastes, `soulsand_valley` is Soul Sand Valley (one word), `roofed_forest` is
  Dark Forest, `mesa` is Badlands, `extreme_hills` is Windswept Hills,
  `cold_taiga` is Snowy Taiga, `ice_plains` is Snowy Plains, `swampland` is
  Swamp, `mushroom_island` is Mushroom Fields. Checked against the 89 ids in
  `bedrock-samples` `metadata/vanilladata_modules/mojang-biomes.json`. Never
  build an id from the display name.
- `Dimension.getBiome(location)` is stable since 2.3.0, and **throws for an
  unloaded chunk**. The other dimension at a player's matching position is
  almost never loaded.
- `Dimension.calculateClosestBiomeFromSeed(pos, biome, { boundingSize })` is
  stable since 2.9.0, and is computed from the seed alone. A `compass-link`
  test build used it to name the Nether biome under an Overworld player. It
  asked for each of the five Nether biomes and took the nearest. **In game the
  result was wrong often enough that the feature was dropped.** Do not treat
  "nearest match from the seed" as "the biome at this spot".
- **UNVERIFIED: whether `setActionBar` shows a `\n` as a second line.**
  `compass-link` 1.2.0 relies on it for its two-line readout.

---

## Script API versioning

- Declaring an **older** stable module version still works on newer engines —
  that is the point of script versioning — so pin the lowest version that has
  what you need, to widen compatibility.
- `runCommandAsync` was **removed** in 2.0.0.
- `Entity.isSleeping` stable since 1.20.40; `get`/`setTimeOfDay` since 1.20.30.

| `@minecraft/server` | Bedrock |
| --- | --- |
| 2.0.0 | 1.21.90 |
| 2.8.0 | 1.26.30 |
| 2.9.0 | 1.26.40 |
| 2.10.0 | 1.26.50 |

---

## Dedicated server (BDS) install

- **BDS cannot read `.mcpack`.** Extract it, with `manifest.json` directly inside
  the folder.
- Activate via `worlds/<level-name>/world_behavior_packs.json` using the
  **header** UUID, not the module UUID. **Append** to the array; replacing it
  disables every other pack.
- `level-name` must match `server.properties` exactly, including letter case.
- Stop the server before editing world files — it rewrites them on shutdown.

**UNVERIFIED:** with a `format_version` 3 manifest,
`world_behavior_packs.json` may want `"version": "1.2.0"` (string) rather than
`[1, 2, 0]`, the two files being required to agree. Try the array first, then the
string.

> This one has a live consequence here. `build_addon.py` normalises every
> version to an array, so the ready-to-paste block in generated release notes
> says `[1, 2, 0]` even for a v3 pack. **Two v3 add-ons are now published**
> (`nightshare` and `creeper-drop-all`), so the hedge is live in real release
> notes: they offer the array first and the string as a fallback. Settling this
> lets the renderer emit whichever form the manifest actually uses and drops the
> second block.

---

## Phantoms: a script cannot reset the counter, so provoke a real sleep

Phantoms watch a **per-player "time since rest"** that only a completed vanilla
sleep clears. Moving the clock with `setTimeOfDay` clears nothing, so any pack
that ends the night itself leaves its players as hunted as if they had never
gone to bed — and it looks broken in exactly the case it was written for.

**The whole scripting surface on the subject is three things**, checked against
Mojang's `metadata/script_modules` at 1.26.50:

| | |
| --- | --- |
| `Entity.isSleeping` | read-only: in a bed right now? |
| `GameRules.doInsomnia` | world-wide switch on phantom **spawning** |
| `GameRules.playersSleepingPercentage` | the sleep threshold vanilla tests against |

No per-player rest value to read or write, no sleep-completed event, and
nothing stat-shaped anywhere else in the API (`Player.resetLevel` is XP,
`Entity.resetProperty` is custom entity properties).

**So do not imitate a sleep — arrange one.** Stop the clock just short of dawn,
drop `playersSleepingPercentage` low enough that a single sleeper satisfies it,
and let the engine perform its own night skip. Everyone in bed is woken through
the game's own path and their counter clears exactly as in an unmodded world.
It is per player, needs no gamerule left flipped, and gives players an obvious
remedy: stay in bed until morning.

Practicalities, all learned building `nightshare/behavior_pack/scripts/handoff.js`:

- **Use 1, not 0.** 0 risks meaning "nobody need sleep" and skipping unprompted.
- **Arm on `>=`, not a window.** A large time skip can carry the clock across a
  narrow band in one tick and step straight over it.
- **Time out and take the night back.** If the sleeper gets up between the
  invitation and the skip, nothing fires; a night parked one tick short of dawn
  forever is far worse than a missed reset.
- **Pause your own fast-forward while armed**, or you race the engine to the
  same sunrise.
- **One owner per gamerule.** Holding vanilla's skip *off* mid-night and
  inviting it *on* at dawn are the same gamerule. Two borrowers each recording
  "the original" would record each other's temporary values and leave the world
  permanently skippable, or permanently not.

`doInsomnia` is the tempting alternative and a poor one: it suppresses spawning
rather than resetting anything, it is world-wide with no per-player form, and
the real counter keeps climbing underneath — so releasing it at dawn brings the
phantoms straight back for anyone who sleeps every few nights rather than
nightly.

---

## Achievements: `product_type` and custom commands

Tested in game on 1.26.x (latest stable, no experiments), 2026-11-06, with a
throwaway script pack on `@minecraft/server` 2.8.0.

**Where to look.** The pause menu shows nothing about achievements either way,
so it proves nothing. The reliable signal is the banner at the top of in-world
**Settings → Game**: "Achievements cannot be earned in this world." That is the
world's permanent lock. Turning cheats on sets it, and it stays after cheats are
turned off again.

- **Without `"metadata": { "product_type": "addon" }`** a behaviour pack shows
  an "Achievements disabled" warning on the create-world screen and under the
  Play button the moment it is enabled. `format_version` 2 or 3 makes no
  difference. It does **not** set the permanent lock: the world showed no
  Settings → Game banner. Not established whether achievements can actually be
  earned while such a pack is active. Every add-on here carries `product_type`
  anyway, and a hand-built test pack should too; with it, the warning is gone.
- **A custom command registered with `cheatsRequired: false` does not set the
  permanent lock.** Both a `CommandPermissionLevel.Any` and a `GameDirectors`
  command ran with cheats off, and Settings → Game showed no banner afterwards.

---

## Patterns that worked

- Persist state in **one** world dynamic property holding a JSON blob. Keep an
  in-memory copy as the source of truth and flush only when dirty.
- `/scriptevent <ns>:<cmd>` is the practical admin command surface. On the BDS
  console, type it **without** the leading slash.
- Re-validate persisted values on load, so a value that stops being legal in a
  later version is dropped rather than carried forward.
- A pack can be unit-tested without Minecraft: mock `@minecraft/server` and drive
  a fake tick loop. A Node ESM loader hook (`module.register`) can redirect the
  bare `@minecraft/server` import to the mock, so the **shipping** scripts load
  unmodified.
