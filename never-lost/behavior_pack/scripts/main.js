/**
 * Never Lost
 *
 * Dropped netherite, anything enchanted with Mending, and optionally any
 * renamed item, stays on the ground indefinitely. See keeper.js for how.
 * The same items survive a death in the void; see rescue.js.
 */

import { system, world } from "@minecraft/server";
import { loadSettings } from "./settings.js";
import { shouldKeep, Tracker } from "./keeper.js";
import { isBelowWorld, restore, snapshot } from "./rescue.js";

/** How often each kept item's age is advanced, in ticks. */
const STEP_TICKS = 100;

/**
 * How often every loaded item is looked at, in ticks. The events below see
 * nearly every item arrive; this catches whatever they do not, such as items
 * already on the ground before the script started.
 */
const SWEEP_TICKS = 600;

const DIMENSIONS = ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"];

const settings = loadSettings();
const tracker = new Tracker();

function stackOf(entity) {
  try {
    return entity.getComponent("minecraft:item")?.itemStack;
  } catch {
    return undefined;
  }
}

/** Start counting an item entity's age, if it is one the settings keep. */
function consider(entity, born) {
  if (!entity.isValid || entity.typeId !== "minecraft:item" || tracker.has(entity.id)) return;
  if (shouldKeep(stackOf(entity), settings)) tracker.watch(entity, born);
}

/**
 * Swap the item for an identical copy in the same place, moving the same way.
 * The copy's despawn clock starts from zero. The stack carries everything with
 * it: enchantments, durability, name, lore and amount.
 */
function refresh(entity) {
  tracker.forget(entity.id);
  if (!entity.isValid) return;
  const stack = stackOf(entity);
  // Re-checked here: the stack can have changed since it was first seen.
  if (!shouldKeep(stack, settings)) return;

  const { dimension, location } = entity;
  const velocity = entity.getVelocity();
  // The copy appears before the original goes, so a failure part-way through
  // can never lose the item. Both happen inside one script call, before the
  // game gets a tick in which to merge them.
  const copy = dimension.spawnItem(stack, location);
  try {
    entity.remove();
  } catch {
    copy.remove();
    return;
  }
  try {
    copy.clearVelocity();
    copy.applyImpulse(velocity);
  } catch {
    // Only the drift is lost; the item itself is safe.
  }
  tracker.watch(copy, true);
}

function sweep() {
  for (const id of DIMENSIONS) {
    let entities;
    try {
      entities = world.getDimension(id).getEntities({ type: "minecraft:item" });
    } catch {
      continue;
    }
    for (const entity of entities) consider(entity, false);
  }
}

const anyKept = settings.netherite || settings.mending || settings.named_items;

if (anyKept) {
  world.afterEvents.entitySpawn.subscribe((event) => {
    // "Loaded" is a chunk load: the item may already be old.
    consider(event.entity, event.cause !== "Loaded");
  });
  world.afterEvents.entityLoad.subscribe((event) => consider(event.entity, false));

  system.runInterval(() => {
    for (const entity of tracker.step(STEP_TICKS)) {
      try {
        refresh(entity);
      } catch {
        // One bad item must not stop the rest; it is seen again by the sweep.
      }
    }
  }, STEP_TICKS);

  system.runTimeout(sweep, 20);
  system.runInterval(sweep, SWEEP_TICKS);
}

// ---------------------------------------------------------------------------
// Void deaths
// ---------------------------------------------------------------------------

/** How far from a void death to look for the dropped items, in blocks. */
const DROP_RADIUS = 16;

/** Player id -> the protected items they held, last seen below the world. */
const falling = new Map();

/**
 * Player id -> the items owed to them after a void death. Kept by id rather
 * than on the player, so someone who leaves on the death screen gets them on
 * rejoining, for as long as the world stays open.
 */
const owed = new Map();

function minY(dimension) {
  try {
    return dimension.heightRange.min;
  } catch {
    return -64;
  }
}

function inventoryOf(player) {
  try {
    return player.getComponent("minecraft:inventory")?.container;
  } catch {
    return undefined;
  }
}

function equipmentOf(player) {
  try {
    return player.getComponent("minecraft:equippable");
  } catch {
    return undefined;
  }
}

/**
 * A player who has just died has an empty inventory. A snapshot taken then
 * would overwrite the one the death needs, so the dead are skipped.
 */
function isAlive(player) {
  try {
    return (player.getComponent("minecraft:health")?.currentValue ?? 1) > 0;
  } catch {
    return true;
  }
}

/** Note what each player below the world is carrying, every tick. */
function watchFalling() {
  for (const player of world.getAllPlayers()) {
    try {
      if (!player.isValid || !isAlive(player)) continue;
      const { dimension, location } = player;
      if (isBelowWorld(location.y, minY(dimension))) {
        falling.set(player.id, snapshot(inventoryOf(player), equipmentOf(player), settings));
      } else {
        falling.delete(player.id);
      }
    } catch {
      // Try again next tick.
    }
  }
}

/**
 * The protected items a dead player dropped are below the world and about to
 * be destroyed. Removing them first means a copy can never survive alongside
 * the one handed back, whatever the void does with them.
 */
function clearDrops(dimension, location) {
  const floor = minY(dimension);
  let entities;
  try {
    entities = dimension.getEntities({ type: "minecraft:item", location, maxDistance: DROP_RADIUS });
  } catch {
    return;
  }
  for (const entity of entities) {
    try {
      if (!isBelowWorld(entity.location.y, floor)) continue;
      if (!shouldKeep(stackOf(entity), settings)) continue;
      tracker.forget(entity.id);
      entity.remove();
    } catch {
      // Already gone.
    }
  }
}

function onDeath(event) {
  const player = event.deadEntity;
  const saved = falling.get(player.id);
  falling.delete(player.id);
  if (!saved || saved.length === 0) return;

  let dimension, location;
  try {
    ({ dimension, location } = player);
  } catch {
    return;
  }
  // Dying in the void, or killed by anything else while falling through it:
  // either way the drops land in the void.
  const inVoid = event.damageSource?.cause === "void" || isBelowWorld(location.y, minY(dimension));
  if (!inVoid) return;
  // With keepInventory nothing dropped, so there is nothing to give back.
  try {
    if (world.gameRules.keepInventory) return;
  } catch {
    // Unknown: assume vanilla's default, which is off.
  }

  owed.set(player.id, [...(owed.get(player.id) ?? []), ...saved]);
  // The drops can appear a tick after the death event, so look again.
  clearDrops(dimension, location);
  system.runTimeout(() => clearDrops(dimension, location), 1);
  system.runTimeout(() => clearDrops(dimension, location), 3);
}

function giveBack(player) {
  const saved = owed.get(player.id);
  if (!saved || !player.isValid) return;
  owed.delete(player.id);
  const count = restore(saved, inventoryOf(player), equipmentOf(player), (stack) => {
    try {
      player.dimension.spawnItem(stack, player.location);
    } catch {
      // The world refused the drop; nothing more can be done.
    }
  });
  try {
    player.sendMessage(
      `§aNever Lost:§r ${count} item${count === 1 ? "" : "s"} saved from the void.`,
    );
  } catch {
    // The message is a courtesy only.
  }
}

if (anyKept && settings.void_deaths) {
  system.runInterval(watchFalling, 1);
  world.afterEvents.entityDie.subscribe(onDeath, { entityTypes: ["minecraft:player"] });
  world.afterEvents.playerSpawn.subscribe((event) => {
    // A tick's grace, so the respawned player is fully in the world.
    const player = event.player;
    system.runTimeout(() => giveBack(player), 2);
  });
  world.afterEvents.playerLeave.subscribe((event) => falling.delete(event.playerId));
}
