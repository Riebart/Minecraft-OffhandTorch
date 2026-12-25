import { world, system, EquipmentSlot, ItemStack } from "@minecraft/server";

// ---------------------------------------------------------------------------
// 1. Off-Hand 3D Torch Swap & Normalization Mapping
// ---------------------------------------------------------------------------
const TORCH_SWAP_MAP = {
  "minecraft:torch": {
    offhandId: "offhand_light:torch",
    vanillaId: "minecraft:torch"
  },
  "offhand_light:torch": {
    offhandId: "offhand_light:torch",
    vanillaId: "minecraft:torch"
  },
  "minecraft:soul_torch": {
    offhandId: "offhand_light:soul_torch",
    vanillaId: "minecraft:soul_torch"
  },
  "offhand_light:soul_torch": {
    offhandId: "offhand_light:soul_torch",
    vanillaId: "minecraft:soul_torch"
  },
  "minecraft:copper_torch": {
    offhandId: "offhand_light:copper_torch",
    vanillaId: "minecraft:copper_torch"
  },
  "offhand_light:copper_torch": {
    offhandId: "offhand_light:copper_torch",
    vanillaId: "minecraft:copper_torch"
  },
  "minecraft:redstone_torch": {
    offhandId: "offhand_light:redstone_torch",
    vanillaId: "minecraft:redstone_torch"
  },
  "offhand_light:redstone_torch": {
    offhandId: "offhand_light:redstone_torch",
    vanillaId: "minecraft:redstone_torch"
  }
};

const CUSTOM_TO_VANILLA = {
  "offhand_light:torch": "minecraft:torch",
  "offhand_light:soul_torch": "minecraft:soul_torch",
  "offhand_light:copper_torch": "minecraft:copper_torch",
  "offhand_light:redstone_torch": "minecraft:redstone_torch"
};

// Vanilla items allowed in Bedrock's off-hand slot for 1-step Shield <-> Torch swapping
const VANILLA_OFFHAND_COMPATIBLE = new Set([
  "minecraft:shield",
  "minecraft:totem_of_undying",
  "minecraft:filled_map",
  "minecraft:empty_map",
  "minecraft:arrow",
  "minecraft:firework_rocket",
  "minecraft:nautilus_shell"
]);

// ---------------------------------------------------------------------------
// 2. Main-Hand, Off-Hand & Dropped Item Radiance Table
// ---------------------------------------------------------------------------
const RADIANCE_SOURCES = {
  // Level 15 sources
  "minecraft:lantern": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:copper_lantern": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:exposed_copper_lantern": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:weathered_copper_lantern": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:oxidized_copper_lantern": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:waxed_copper_lantern": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:waxed_exposed_copper_lantern": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:waxed_weathered_copper_lantern": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:waxed_oxidized_copper_lantern": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:glowstone": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:shroomlight": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:sea_lantern": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:ochre_froglight": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:verdant_froglight": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:pearlescent_froglight": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:beacon": { level: 15, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:jack_o_lantern": { level: 15, waterExtinguishes: true, fizzOnSubmerge: true },
  "minecraft:lava_bucket": { level: 15, waterExtinguishes: true, fizzOnSubmerge: true },

  // Level 14 sources (Standard & Copper Torches)
  "minecraft:torch": { level: 14, waterExtinguishes: true, fizzOnSubmerge: true },
  "offhand_light:torch": { level: 14, waterExtinguishes: true, fizzOnSubmerge: true },
  "minecraft:copper_torch": { level: 14, waterExtinguishes: true, fizzOnSubmerge: true },
  "offhand_light:copper_torch": { level: 14, waterExtinguishes: true, fizzOnSubmerge: true },
  "minecraft:end_rod": { level: 14, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:glow_berries": { level: 14, waterExtinguishes: false, fizzOnSubmerge: false },

  // Level 10 sources (Soul Torches, Soul Lanterns, Blaze Rods)
  "minecraft:soul_torch": { level: 10, waterExtinguishes: true, fizzOnSubmerge: true },
  "offhand_light:soul_torch": { level: 10, waterExtinguishes: true, fizzOnSubmerge: true },
  "minecraft:soul_lantern": { level: 10, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:blaze_rod": { level: 10, waterExtinguishes: true, fizzOnSubmerge: true },
  "minecraft:glowstone_dust": { level: 10, waterExtinguishes: false, fizzOnSubmerge: false },

  // Level 7 sources (Redstone Torches, Magma Cream, Glow Ink)
  "minecraft:redstone_torch": { level: 7, waterExtinguishes: true, fizzOnSubmerge: false },
  "offhand_light:redstone_torch": { level: 7, waterExtinguishes: true, fizzOnSubmerge: false },
  "minecraft:magma_cream": { level: 7, waterExtinguishes: false, fizzOnSubmerge: false },
  "minecraft:glow_ink_sac": { level: 7, waterExtinguishes: false, fizzOnSubmerge: false }
};

const DOUBLE_SNEAK_WINDOW_TICKS = 8; // 0.4s double-tap window
const DROPPED_SCAN_RADIUS = 40;
const MAX_DROPPED_LIGHTS = 24;
const LEAD_SPEED_THRESHOLD = 0.23;

const PLAYER_DYN_PROP = "offhand_light:last_light_pos";
const WORLD_POOL_PROP = "offhand_light:world_light_pool";

// Global pooled light state: coordKey -> { dimId, x, y, z, level, blockId }
const activeWorldLights = new Map();

// Per-player trackers
const sneakState = new Map(); // playerId -> { wasSneaking: boolean, lastTapTick: number }
const submergedFlameState = new Map(); // playerId -> boolean
const extinguishedDroppedItems = new Set(); // entityId

function lightBlockForLevel(level) {
  const clamped = Math.max(1, Math.min(15, Math.floor(level)));
  return `minecraft:light_block_${clamped}`;
}

function makeCoordKey(dimId, x, y, z) {
  return `${dimId}|${x}|${y}|${z}`;
}

function isAnyLightBlock(typeId) {
  return typeof typeId === "string" && typeId.startsWith("minecraft:light_block_");
}

function isWaterAt(dim, x, y, z) {
  try {
    const b = dim.getBlock({ x, y, z });
    if (!b) return false;
    return (
      b.typeId === "minecraft:water" ||
      b.typeId === "minecraft:flowing_water" ||
      b.isWaterlogged === true
    );
  } catch {
    return false;
  }
}

function clearManagedBlock(record) {
  if (!record) return;
  try {
    const dim = world.getDimension(record.dimId);
    const block = dim.getBlock({ x: record.x, y: record.y, z: record.z });
    if (block && isAnyLightBlock(block.typeId)) {
      block.setType("minecraft:air");
    }
  } catch {
    // Chunk may be unloaded
  }
}

function persistWorldPool() {
  try {
    if (activeWorldLights.size === 0) {
      world.setDynamicProperty(WORLD_POOL_PROP, undefined);
      return;
    }
    const entries = [];
    for (const rec of activeWorldLights.values()) {
      entries.push(`${rec.dimId},${rec.x},${rec.y},${rec.z}`);
      if (entries.length >= 120) break;
    }
    world.setDynamicProperty(WORLD_POOL_PROP, entries.join(";"));
  } catch {}
}

// Recover and clean any persisted light blocks from an unexpected world close or reload
system.run(() => {
  try {
    const raw = world.getDynamicProperty(WORLD_POOL_PROP);
    if (typeof raw === "string" && raw.length > 0) {
      for (const token of raw.split(";")) {
        const [dimId, xs, ys, zs] = token.split(",");
        if (!dimId) continue;
        clearManagedBlock({
          dimId,
          x: Number(xs),
          y: Number(ys),
          z: Number(zs)
        });
      }
      world.setDynamicProperty(WORLD_POOL_PROP, undefined);
    }
  } catch {}
});

// ---------------------------------------------------------------------------
// 3. Tactile Audio & Particle Feedback Helpers
// ---------------------------------------------------------------------------
function playSwapAudio(player, equippedTorch) {
  try {
    player.playSound("armor.equip_generic", { volume: 0.65, pitch: equippedTorch ? 1.15 : 0.9 });
    if (equippedTorch) {
      player.playSound("fire.ignite", { volume: 0.25, pitch: 1.25 });
    }
  } catch {}
}

function triggerSubmergeFizz(dim, location) {
  try {
    dim.playSound("random.fizz", location, { volume: 0.4, pitch: 1.2 });
    for (let i = 0; i < 4; i++) {
      const offset = {
        x: location.x + (Math.random() - 0.5) * 0.5,
        y: location.y + 1.25 + Math.random() * 0.3,
        z: location.z + (Math.random() - 0.5) * 0.5
      };
      dim.spawnParticle("minecraft:basic_smoke_particle", offset);
    }
  } catch {}
}

function triggerResurfaceRelight(player) {
  try {
    player.playSound("fire.ignite", { volume: 0.3, pitch: 1.15 });
  } catch {}
}

// ---------------------------------------------------------------------------
// 4. Unified Off-Hand Swap & Empty-Hand Retrieve Logic
// ---------------------------------------------------------------------------
function trySwapOffhandTorch(player) {
  const equippable = player.getComponent("minecraft:equippable");
  if (!equippable) return false;

  const currentMain = equippable.getEquipment(EquipmentSlot.Mainhand);
  const currentOff = equippable.getEquipment(EquipmentSlot.Offhand);

  const mainSwap = currentMain ? TORCH_SWAP_MAP[currentMain.typeId] : null;
  const offSwap = currentOff ? TORCH_SWAP_MAP[currentOff.typeId] : null;

  // Case A: Main hand holds a Torch (Standard, Soul, Copper, or Redstone)
  if (currentMain && mainSwap) {
    // Merge stacks if identical torch variant is already equipped in off-hand
    if (
      currentOff &&
      offSwap &&
      offSwap.offhandId === mainSwap.offhandId &&
      currentOff.amount < currentOff.maxAmount
    ) {
      const space = currentOff.maxAmount - currentOff.amount;
      const transfer = Math.min(space, currentMain.amount);
      const mergedStack = new ItemStack(mainSwap.offhandId, currentOff.amount + transfer);
      let placed = false;
      try {
        placed = equippable.setEquipment(EquipmentSlot.Offhand, mergedStack);
      } catch {}
      if (!placed) {
        try {
          player.runCommand(
            `replaceitem entity @s slot.weapon.offhand 0 ${mainSwap.offhandId} ${mergedStack.amount}`
          );
          placed = true;
        } catch {}
      }
      if (!placed) return false;

      const remaining = currentMain.amount - transfer;
      if (remaining > 0) {
        const rest = currentMain.clone();
        rest.amount = remaining;
        equippable.setEquipment(EquipmentSlot.Mainhand, rest);
      } else {
        equippable.setEquipment(EquipmentSlot.Mainhand, undefined);
      }
      playSwapAudio(player, true);
      return true;
    }

    // Equip 3D attachable variant in off-hand (with replaceitem fallback for Bedrock UI slot quirks)
    const nextOffhand = new ItemStack(mainSwap.offhandId, currentMain.amount);
    let equipped = false;
    try {
      equipped = equippable.setEquipment(EquipmentSlot.Offhand, nextOffhand);
    } catch {}
    if (!equipped) {
      try {
        player.runCommand(
          `replaceitem entity @s slot.weapon.offhand 0 ${mainSwap.offhandId} ${nextOffhand.amount}`
        );
        equipped = true;
      } catch {}
    }
    if (!equipped) return false;

    // Return previous off-hand item to main hand (normalizing custom torches back to vanilla)
    if (currentOff && offSwap) {
      equippable.setEquipment(
        EquipmentSlot.Mainhand,
        new ItemStack(offSwap.vanillaId, currentOff.amount)
      );
    } else {
      equippable.setEquipment(EquipmentSlot.Mainhand, currentOff);
    }

    playSwapAudio(player, true);
    return true;
  }

  // Case B: Main hand is EMPTY and off-hand holds a torch -> Retrieve as vanilla stack!
  if (!currentMain && currentOff && offSwap) {
    equippable.setEquipment(
      EquipmentSlot.Mainhand,
      new ItemStack(offSwap.vanillaId, currentOff.amount)
    );
    equippable.setEquipment(EquipmentSlot.Offhand, undefined);
    playSwapAudio(player, false);
    return true;
  }

  // Case C: Main hand holds a Shield/Totem/Map and off-hand holds a torch -> Swap cleanly!
  if (
    currentMain &&
    VANILLA_OFFHAND_COMPATIBLE.has(currentMain.typeId) &&
    currentOff &&
    offSwap
  ) {
    let placed = false;
    try {
      placed = equippable.setEquipment(EquipmentSlot.Offhand, currentMain);
    } catch {}
    if (placed) {
      equippable.setEquipment(
        EquipmentSlot.Mainhand,
        new ItemStack(offSwap.vanillaId, currentOff.amount)
      );
      playSwapAudio(player, false);
      return true;
    }
  }

  return false;
}

// ---------------------------------------------------------------------------
// 5. Event Subscriptions (Air-Use Shortcut, Death/Drop Cleanup & Spawn Sweep)
// ---------------------------------------------------------------------------
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  if (!initialSpawn) return;
  try {
    const raw = player.getDynamicProperty(PLAYER_DYN_PROP);
    if (typeof raw === "string" && raw.length > 0) {
      clearManagedBlock(JSON.parse(raw));
      player.setDynamicProperty(PLAYER_DYN_PROP, undefined);
    }
  } catch {}
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  sneakState.delete(playerId);
  submergedFlameState.delete(playerId);
});

// Open-Air Right-Click / Long-Press quick-swap shortcut (complementing Double-Sneak)
world.afterEvents.itemUse.subscribe((event) => {
  const player = event.source;
  const item = event.itemStack;
  if (!player || player.typeId !== "minecraft:player" || !item) return;
  if (!TORCH_SWAP_MAP[item.typeId] && !VANILLA_OFFHAND_COMPATIBLE.has(item.typeId)) return;

  const hit = player.getBlockFromViewDirection({ maxDistance: 6 });
  if (hit) return;

  trySwapOffhandTorch(player);
});

// Reads the item stack from a dropped item entity without reverting Off-Hand Torch variants
function getDroppedItemStack(entity) {
  try {
    if (!entity || !entity.isValid || entity.typeId !== "minecraft:item") return null;
    return entity.getComponent("minecraft:item")?.itemStack ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 6. Voxel Selection with Velocity Lead-Ahead & Falling Block Safety
// ---------------------------------------------------------------------------
function collectFallingBlockHazards(dim) {
  const hazards = new Set();
  try {
    for (const fb of dim.getEntities({ type: "minecraft:falling_block" })) {
      const fx = Math.floor(fb.location.x);
      const fy = Math.floor(fb.location.y);
      const fz = Math.floor(fb.location.z);
      hazards.add(`${fx},${fy + 1},${fz}`);
      hazards.add(`${fx},${fy},${fz}`);
      hazards.add(`${fx},${fy - 1},${fz}`);
      hazards.add(`${fx},${fy - 2},${fz}`);
    }
  } catch {}
  return hazards;
}

function canClaimVoxel(dim, dimId, x, y, z, hazards) {
  if (hazards && hazards.has(`${x},${y},${z}`)) return false;
  try {
    const b = dim.getBlock({ x, y, z });
    if (!b) return false;
    // Only claim pure air or blocks already managed by our active pool (protects Adventure Map light_blocks)
    if (b.typeId === "minecraft:air") return true;
    return activeWorldLights.has(makeCoordKey(dimId, x, y, z));
  } catch {
    return false;
  }
}

function computeLeadOffset(player) {
  try {
    const v = player.getVelocity();
    const speed = Math.hypot(v.x, v.y, v.z);
    if (speed < LEAD_SPEED_THRESHOLD) return null;
    const dx = Math.abs(v.x / speed) > 0.38 ? Math.sign(v.x) : 0;
    const dy = Math.abs(v.y / speed) > 0.48 ? Math.sign(v.y) : 0;
    const dz = Math.abs(v.z / speed) > 0.38 ? Math.sign(v.z) : 0;
    if (dx === 0 && dy === 0 && dz === 0) return null;
    return { dx, dy, dz };
  } catch {
    return null;
  }
}

function findBestLightVoxel(dim, dimId, bx, by, bz, baseLevel, lead, hazards, upperBodyBias = true) {
  const primaryY = upperBodyBias ? by + 1 : by;
  const secondaryY = upperBodyBias ? by : by + 1;

  // 1. Velocity lead-ahead while sprinting/flying (only if upper body isn't blocked by a wall)
  if (lead && canClaimVoxel(dim, dimId, bx, primaryY, bz, hazards)) {
    const lx = bx + lead.dx;
    const ly = primaryY + lead.dy;
    const lz = bz + lead.dz;
    if (canClaimVoxel(dim, dimId, lx, ly, lz, hazards)) {
      return { x: lx, y: ly, z: lz, level: baseLevel };
    }
  }

  // 2. Direct player/entity voxel candidates at full radiance level
  if (canClaimVoxel(dim, dimId, bx, primaryY, bz, hazards)) {
    return { x: bx, y: primaryY, z: bz, level: baseLevel };
  }
  if (canClaimVoxel(dim, dimId, bx, secondaryY, bz, hazards)) {
    return { x: bx, y: secondaryY, z: bz, level: baseLevel };
  }

  // 3. Adjacent air fallbacks at (level - 1) when standing inside ladders, doors, tall grass, or vines
  if (baseLevel <= 1) return null;
  const fallbackLevel = baseLevel - 1;
  const neighbors = [
    { x: bx + 1, y: primaryY, z: bz },
    { x: bx - 1, y: primaryY, z: bz },
    { x: bx, y: primaryY, z: bz + 1 },
    { x: bx, y: primaryY, z: bz - 1 },
    { x: bx, y: primaryY + 1, z: bz }
  ];

  for (const n of neighbors) {
    if (canClaimVoxel(dim, dimId, n.x, n.y, n.z, hazards)) {
      return { x: n.x, y: n.y, z: n.z, level: fallbackLevel };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// 7. Main Per-Tick Pooled Lighting & Gesture Loop
// ---------------------------------------------------------------------------
system.runInterval(() => {
  const currentTick = system.currentTick;
  const players = world.getAllPlayers();

  // desiredPool: coordKey -> { dim, dimId, x, y, z, level }
  const desiredPool = new Map();
  const hazardsByDim = new Map();
  const scannedDroppedIds = new Set();
  let droppedLightsCount = 0;

  function getHazards(dim) {
    let h = hazardsByDim.get(dim.id);
    if (!h) {
      h = collectFallingBlockHazards(dim);
      hazardsByDim.set(dim.id, h);
    }
    return h;
  }

  function addDesiredLight(dim, x, y, z, level) {
    const key = makeCoordKey(dim.id, x, y, z);
    const existing = desiredPool.get(key);
    if (!existing || level > existing.level) {
      desiredPool.set(key, { dim, dimId: dim.id, x, y, z, level });
    }
  }

  for (const player of players) {
    if (!player.isValid) continue;

    // A. Double-Sneak Gesture Detection (works in tight 1x2 tunnels & on touch/controller/PC)
    const isSneaking = Boolean(player.isSneaking);
    const sState = sneakState.get(player.id) ?? { wasSneaking: false, lastTapTick: -100 };
    if (isSneaking && !sState.wasSneaking && !player.isSleeping) {
      const delta = currentTick - sState.lastTapTick;
      if (delta > 0 && delta <= DOUBLE_SNEAK_WINDOW_TICKS) {
        if (trySwapOffhandTorch(player)) {
          sState.lastTapTick = -100;
        } else {
          sState.lastTapTick = currentTick;
        }
      } else {
        sState.lastTapTick = currentTick;
      }
    }
    sState.wasSneaking = isSneaking;
    sneakState.set(player.id, sState);

    const equippable = player.getComponent("minecraft:equippable");
    const mainItem = equippable?.getEquipment(EquipmentSlot.Mainhand);
    let offItem = equippable?.getEquipment(EquipmentSlot.Offhand);

    // Upgrade raw vanilla torches placed into off-hand via /replaceitem into 3D attachables
    if (equippable && offItem && TORCH_SWAP_MAP[offItem.typeId]) {
      const expectedOffId = TORCH_SWAP_MAP[offItem.typeId].offhandId;
      if (offItem.typeId !== expectedOffId) {
        try {
          const upgraded = new ItemStack(expectedOffId, offItem.amount);
          if (equippable.setEquipment(EquipmentSlot.Offhand, upgraded)) {
            offItem = upgraded;
          }
        } catch {}
      }
    }

    const dim = player.dimension;
    const bx = Math.floor(player.location.x);
    const by = Math.floor(player.location.y);
    const bz = Math.floor(player.location.z);
    const submergedHead = isWaterAt(dim, bx, by + 1, bz);

    const mainSource = mainItem ? RADIANCE_SOURCES[mainItem.typeId] : null;
    const offSource = offItem ? RADIANCE_SOURCES[offItem.typeId] : null;

    // C. Underwater Extinguish "Fizz" & Smoke Puff + Resurface Relight Cue
    const holdingFizzableFlame = Boolean(
      (mainSource && mainSource.fizzOnSubmerge) || (offSource && offSource.fizzOnSubmerge)
    );
    const wasSubmerged = submergedFlameState.get(player.id) === true;

    if (holdingFizzableFlame) {
      if (submergedHead && !wasSubmerged) {
        triggerSubmergeFizz(dim, player.location);
        submergedFlameState.set(player.id, true);
      } else if (!submergedHead && wasSubmerged) {
        triggerResurfaceRelight(player);
        submergedFlameState.set(player.id, false);
      }
    } else {
      submergedFlameState.set(player.id, submergedHead);
    }

    // D. Compute max effective radiance across Main Hand and Off-Hand
    let effectiveLevel = 0;
    if (mainSource && !(mainSource.waterExtinguishes && submergedHead)) {
      effectiveLevel = Math.max(effectiveLevel, mainSource.level);
    }
    if (offSource && !(offSource.waterExtinguishes && submergedHead)) {
      effectiveLevel = Math.max(effectiveLevel, offSource.level);
    }

    const hazards = getHazards(dim);

    if (effectiveLevel > 0) {
      const lead = computeLeadOffset(player);
      const spot = findBestLightVoxel(dim, dim.id, bx, by, bz, effectiveLevel, lead, hazards, true);
      if (spot) {
        addDesiredLight(dim, spot.x, spot.y, spot.z, spot.level);
        try {
          player.setDynamicProperty(
            PLAYER_DYN_PROP,
            JSON.stringify({ dimId: dim.id, x: spot.x, y: spot.y, z: spot.z })
          );
        } catch {}
      }
    } else {
      try {
        if (player.getDynamicProperty(PLAYER_DYN_PROP) !== undefined) {
          player.setDynamicProperty(PLAYER_DYN_PROP, undefined);
        }
      } catch {}
    }

    // E. Dropped Torch Ravine & Cave Shaft Illumination
    if (droppedLightsCount < MAX_DROPPED_LIGHTS) {
      try {
        const nearbyItems = dim.getEntities({
          type: "minecraft:item",
          location: player.location,
          maxDistance: DROPPED_SCAN_RADIUS
        });

        for (const itemEnt of nearbyItems) {
          if (droppedLightsCount >= MAX_DROPPED_LIGHTS) break;
          if (!itemEnt.isValid || scannedDroppedIds.has(itemEnt.id)) continue;
          scannedDroppedIds.add(itemEnt.id);

          const stack = getDroppedItemStack(itemEnt);
          if (!stack) continue;

          const dropSource = RADIANCE_SOURCES[stack.typeId];
          if (!dropSource) continue;

          const ix = Math.floor(itemEnt.location.x);
          const iy = Math.floor(itemEnt.location.y);
          const iz = Math.floor(itemEnt.location.z);
          const dropInWater = isWaterAt(dim, ix, iy, iz);

          if (dropSource.waterExtinguishes && dropInWater) {
            if (dropSource.fizzOnSubmerge && !extinguishedDroppedItems.has(itemEnt.id)) {
              extinguishedDroppedItems.add(itemEnt.id);
              triggerSubmergeFizz(dim, { x: itemEnt.location.x, y: itemEnt.location.y - 1, z: itemEnt.location.z });
            }
            continue;
          }

          extinguishedDroppedItems.delete(itemEnt.id);
          const dropSpot = findBestLightVoxel(
            dim,
            dim.id,
            ix,
            iy,
            iz,
            dropSource.level,
            null,
            hazards,
            false
          );
          if (dropSpot) {
            addDesiredLight(dim, dropSpot.x, dropSpot.y, dropSpot.z, dropSpot.level);
            droppedLightsCount++;
          }
        }
      } catch {}
    }
  }

  // F. Reconcile Global Pooled World Lights (Zero Multiplayer Light-Stealing)
  let poolChanged = false;

  // 1. Clear light blocks no longer claimed by any player or dropped torch
  for (const [key, prevRecord] of activeWorldLights.entries()) {
    if (!desiredPool.has(key)) {
      clearManagedBlock(prevRecord);
      activeWorldLights.delete(key);
      poolChanged = true;
    }
  }

  // 2. Place or update all currently claimed light blocks at their pooled max level
  for (const [key, target] of desiredPool.entries()) {
    const targetBlockId = lightBlockForLevel(target.level);
    const existingRecord = activeWorldLights.get(key);

    if (existingRecord && existingRecord.blockId === targetBlockId) {
      try {
        const currentBlock = target.dim.getBlock({ x: target.x, y: target.y, z: target.z });
        if (currentBlock && currentBlock.typeId === targetBlockId) {
          continue;
        }
      } catch {}
    }

    try {
      const destBlock = target.dim.getBlock({ x: target.x, y: target.y, z: target.z });
      if (destBlock && (destBlock.typeId === "minecraft:air" || activeWorldLights.has(key))) {
        destBlock.setType(targetBlockId);
        activeWorldLights.set(key, {
          dimId: target.dimId,
          x: target.x,
          y: target.y,
          z: target.z,
          level: target.level,
          blockId: targetBlockId
        });
        poolChanged = true;
      }
    } catch {}
  }

  if (poolChanged) {
    persistWorldPool();
  }
}, 1);
