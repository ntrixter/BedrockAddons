// Drives keeper.js with plain objects. It never imports @minecraft/server, so
// it needs no mock and no install step: `node run.js`.

import assert from "node:assert/strict";
import {
  DESPAWN_TICKS,
  hasMending,
  NETHERITE,
  REFRESH_AT,
  shouldKeep,
  Tracker,
} from "../behavior_pack/scripts/keeper.js";
import {
  EQUIPMENT_SLOTS,
  hasVanishing,
  isBelowWorld,
  restore,
  snapshot,
} from "../behavior_pack/scripts/rescue.js";

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("ok - " + name);
}

const all = { netherite: true, mending: true, named_items: true };
const netheriteOnly = { netherite: true, mending: false, named_items: false };
const mendingOnly = { netherite: false, mending: true, named_items: false };
const namedOnly = { netherite: false, mending: false, named_items: true };
const neither = { netherite: false, mending: false, named_items: false };

/** A stack whose enchantable component reports the given enchantments. */
const enchanted = (typeId, ...ids) => ({
  typeId,
  getComponent: (c) =>
    c === "minecraft:enchantable" ? { hasEnchantment: (e) => ids.includes(e) } : undefined,
});

let nextId = 0;
const entity = () => ({ id: String(nextId++), isValid: true });

test("every netherite item is kept", () => {
  assert.equal(NETHERITE.size, 17);
  for (const typeId of NETHERITE) assert.ok(shouldKeep({ typeId }, netheriteOnly), typeId);
});

test("netherite materials are kept, not only the gear", () => {
  for (const typeId of [
    "minecraft:ancient_debris",
    "minecraft:netherite_scrap",
    "minecraft:netherite_ingot",
    "minecraft:netherite_block",
    "minecraft:netherite_upgrade_smithing_template",
  ]) {
    assert.ok(NETHERITE.has(typeId), typeId);
  }
});

test("other gear is left alone", () => {
  assert.equal(shouldKeep({ typeId: "minecraft:diamond_sword" }, netheriteOnly), false);
  assert.equal(shouldKeep(enchanted("minecraft:diamond_sword", "sharpness"), all), false);
});

test("anything with Mending is kept", () => {
  assert.equal(shouldKeep(enchanted("minecraft:diamond_pickaxe", "efficiency", "mending"), mendingOnly), true);
  assert.equal(shouldKeep(enchanted("minecraft:elytra", "mending"), mendingOnly), true);
});

test("the Mending toggle switches it off", () => {
  assert.equal(shouldKeep(enchanted("minecraft:diamond_pickaxe", "mending"), netheriteOnly), false);
});

test("an item that cannot be enchanted is not Mending", () => {
  assert.equal(hasMending({ typeId: "minecraft:dirt", getComponent: () => undefined }), false);
  assert.equal(hasMending({ typeId: "minecraft:dirt" }), false);
  assert.equal(
    hasMending({
      typeId: "minecraft:dirt",
      getComponent: () => {
        throw new Error("engine");
      },
    }),
    false,
  );
});

test("the netherite toggle switches gear off", () => {
  assert.equal(shouldKeep({ typeId: "minecraft:netherite_sword" }, namedOnly), false);
  assert.equal(shouldKeep({ typeId: "minecraft:netherite_ingot" }, mendingOnly), false);
  assert.equal(shouldKeep({ typeId: "minecraft:netherite_sword" }, neither), false);
});

test("renamed items are kept only with the setting on", () => {
  const named = { typeId: "minecraft:dirt", nameTag: "Precious" };
  assert.equal(shouldKeep(named, netheriteOnly), false);
  assert.equal(shouldKeep(named, namedOnly), true);
});

test("an empty or missing name is not a name", () => {
  assert.equal(shouldKeep({ typeId: "minecraft:dirt", nameTag: "" }, namedOnly), false);
  assert.equal(shouldKeep({ typeId: "minecraft:dirt" }, namedOnly), false);
  assert.equal(shouldKeep(undefined, all), false);
});

test("the refresh comes with a minute to spare", () => {
  assert.ok(REFRESH_AT <= DESPAWN_TICKS - 1200);
});

test("a newly dropped item is due at four minutes, not before", () => {
  const t = new Tracker();
  const e = entity();
  t.watch(e, true);
  let ticks = 0;
  while (ticks + 100 < REFRESH_AT) {
    ticks += 100;
    assert.deepEqual(t.step(100), [], "due early at " + ticks);
  }
  assert.deepEqual(t.step(100), [e]);
});

test("an item of unknown age is due at once", () => {
  const t = new Tracker();
  const e = entity();
  t.watch(e, false);
  assert.deepEqual(t.step(100), [e]);
});

test("watching twice does not reset the count", () => {
  const t = new Tracker();
  const e = entity();
  t.watch(e, false);
  t.watch(e, true);
  assert.deepEqual(t.step(100), [e]);
});

test("an item that is gone is forgotten", () => {
  const t = new Tracker();
  const e = entity();
  t.watch(e, true);
  e.isValid = false;
  assert.deepEqual(t.step(100), []);
  assert.equal(t.size, 0);
});

test("a forgotten item can be watched again from zero", () => {
  const t = new Tracker();
  const e = entity();
  t.watch(e, false);
  t.forget(e.id);
  t.watch(e, true);
  assert.deepEqual(t.step(100), []);
});

// --- void deaths -----------------------------------------------------------

/** A stack that can be cloned, as an engine ItemStack can. */
const item = (typeId, extra = {}) => {
  const s = { typeId, amount: 1, ...extra };
  s.clone = () => ({ ...s, cloned: true });
  return s;
};

/** A container of `size` slots holding the given items by slot. */
function makeContainer(size, items = {}) {
  const slots = new Array(size).fill(undefined);
  for (const [i, s] of Object.entries(items)) slots[i] = s;
  return {
    slots,
    size,
    getItem: (i) => slots[i],
    setItem: (i, s) => {
      slots[i] = s;
    },
    addItem(s) {
      const i = slots.findIndex((x) => x === undefined);
      if (i < 0) return s;
      slots[i] = s;
      return undefined;
    },
  };
}

function makeEquipment(items = {}) {
  const worn = { ...items };
  return {
    worn,
    getEquipment: (slot) => worn[slot],
    setEquipment: (slot, s) => {
      worn[slot] = s;
      return true;
    },
  };
}

const voidAll = { ...all, void_deaths: true };

test("below the lowest block counts as below the world", () => {
  assert.equal(isBelowWorld(-0.5, 0), true);
  assert.equal(isBelowWorld(0, 0), false);
  assert.equal(isBelowWorld(-65, -64), true);
});

test("a snapshot copies only the protected items, with their slots", () => {
  const sword = item("minecraft:netherite_sword");
  const dirt = item("minecraft:dirt");
  const boots = item("minecraft:netherite_boots");
  const saved = snapshot(
    makeContainer(36, { 0: sword, 5: dirt }),
    makeEquipment({ Feet: boots, Head: item("minecraft:iron_helmet") }),
    netheriteOnly,
  );
  assert.deepEqual(
    saved.map(({ kind, slot, stack }) => [kind, slot, stack.typeId, stack.cloned]),
    [
      ["slot", 0, "minecraft:netherite_sword", true],
      ["equipment", "Feet", "minecraft:netherite_boots", true],
    ],
  );
});

test("a snapshot respects the other settings", () => {
  const pick = { ...enchanted("minecraft:diamond_pickaxe", "mending"), clone() { return this; } };
  assert.equal(snapshot(makeContainer(36, { 3: pick }), undefined, voidAll).length, 1);
  assert.equal(snapshot(makeContainer(36, { 3: pick }), undefined, netheriteOnly).length, 0);
});

test("Curse of Vanishing is never brought back", () => {
  const cursed = { ...enchanted("minecraft:netherite_sword", "vanishing"), clone() { return this; } };
  assert.equal(hasVanishing(cursed), true);
  assert.equal(snapshot(makeContainer(36, { 0: cursed }), undefined, voidAll).length, 0);
});

test("a snapshot survives a missing inventory or equipment", () => {
  assert.deepEqual(snapshot(undefined, undefined, voidAll), []);
});

test("restore puts items back where they were", () => {
  const sword = item("minecraft:netherite_sword");
  const boots = item("minecraft:netherite_boots");
  const container = makeContainer(36);
  const equipment = makeEquipment();
  const dropped = [];
  const n = restore(
    [
      { kind: "slot", slot: 7, stack: sword },
      { kind: "equipment", slot: "Feet", stack: boots },
    ],
    container,
    equipment,
    (s) => dropped.push(s),
  );
  assert.equal(n, 2);
  assert.equal(container.slots[7], sword);
  assert.equal(equipment.worn.Feet, boots);
  assert.deepEqual(dropped, []);
});

test("an occupied slot sends the item elsewhere in the inventory", () => {
  const sword = item("minecraft:netherite_sword");
  const boots = item("minecraft:netherite_boots");
  const container = makeContainer(36, { 7: item("minecraft:dirt") });
  const equipment = makeEquipment({ Feet: item("minecraft:leather_boots") });
  restore(
    [
      { kind: "slot", slot: 7, stack: sword },
      { kind: "equipment", slot: "Feet", stack: boots },
    ],
    container,
    equipment,
    () => assert.fail("nothing should be dropped"),
  );
  assert.equal(container.slots[0], sword);
  assert.equal(container.slots[1], boots);
});

test("a full inventory drops the item rather than losing it", () => {
  const full = makeContainer(2, { 0: item("minecraft:dirt"), 1: item("minecraft:dirt") });
  const sword = item("minecraft:netherite_sword");
  const dropped = [];
  restore([{ kind: "slot", slot: 0, stack: sword }], full, makeEquipment(), (s) => dropped.push(s));
  assert.deepEqual(dropped, [sword]);
});

test("the main hand is not an equipment slot, so it is never saved twice", () => {
  assert.equal(EQUIPMENT_SLOTS.includes("Mainhand"), false);
});

console.log(`\n${passed} passed`);
