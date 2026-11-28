/**
 * Never Lost - void deaths.
 *
 * A player who dies in the void drops their inventory into the void, where it
 * is destroyed at once. No stable event fires before the drop, so the pack
 * keeps its own copy instead: while a player is below the bottom of the world
 * it notes, every tick, which of their items the settings protect. If they die
 * down there, those items are handed back when they respawn. Anything else
 * they carried is lost, exactly as without the pack.
 *
 * Nothing here imports @minecraft/server, so the tests drive it with plain
 * objects.
 */

import { shouldKeep } from "./keeper.js";

/** The armour and off-hand slots. The main hand is a slot in the inventory. */
export const EQUIPMENT_SLOTS = ["Head", "Chest", "Legs", "Feet", "Offhand"];

/** Below the lowest block of its dimension: falling, with nothing to land on. */
export function isBelowWorld(y, minY) {
  return y < minY;
}

/**
 * Curse of Vanishing destroys an item on any death, so the pack never brings
 * one back: a void death must not be kinder than any other death.
 */
export function hasVanishing(stack) {
  try {
    return stack.getComponent("minecraft:enchantable")?.hasEnchantment("vanishing") === true;
  } catch {
    return false;
  }
}

function worthSaving(stack, settings) {
  return !!stack && shouldKeep(stack, settings) && !hasVanishing(stack);
}

/**
 * Copies of every protected item the player holds, with where each one was.
 * `container` is the 36-slot inventory and `equippable` the armour and
 * off-hand slots; either may be missing.
 */
export function snapshot(container, equippable, settings) {
  const saved = [];
  if (container) {
    for (let slot = 0; slot < container.size; slot++) {
      let stack;
      try {
        stack = container.getItem(slot);
      } catch {
        continue;
      }
      if (worthSaving(stack, settings)) saved.push({ kind: "slot", slot, stack: stack.clone() });
    }
  }
  if (equippable) {
    for (const slot of EQUIPMENT_SLOTS) {
      let stack;
      try {
        stack = equippable.getEquipment(slot);
      } catch {
        continue;
      }
      if (worthSaving(stack, settings)) saved.push({ kind: "equipment", slot, stack: stack.clone() });
    }
  }
  return saved;
}

/**
 * Hand the saved items back. Each goes to the slot it came from when that slot
 * is empty, otherwise anywhere in the inventory, otherwise onto the ground at
 * the player's feet through `drop`. Nothing is ever discarded. Returns how
 * many stacks went back.
 */
export function restore(saved, container, equippable, drop) {
  let count = 0;
  for (const { kind, slot, stack } of saved) {
    let placed = false;
    try {
      if (kind === "equipment" && equippable && !equippable.getEquipment(slot)) {
        placed = equippable.setEquipment(slot, stack) !== false;
      } else if (kind === "slot" && container && !container.getItem(slot)) {
        container.setItem(slot, stack);
        placed = true;
      }
    } catch {
      placed = false;
    }
    if (!placed) {
      let leftover = stack;
      try {
        if (container) leftover = container.addItem(stack);
      } catch {
        leftover = stack;
      }
      if (leftover) drop(leftover);
    }
    count++;
  }
  return count;
}
