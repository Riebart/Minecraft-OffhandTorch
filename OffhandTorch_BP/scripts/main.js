import { world, system, EquipmentSlot } from "@minecraft/server";

// ---------------------------------------------------------------------------
// 1. Main-Hand, Off-Hand & Dropped Item Radiance Table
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

const DROPPED_SCAN_RADIUS = 40;
const MAX_DROPPED_LIGHTS = 24;
const LEAD_SPEED_THRESHOLD = 0.23;

const PLAYER_DYN_PROP = "offhand_light:last_light_pos";
const WORLD_POOL_PROP = "offhand_light:world_light_pool";

// Global pooled light state: coordKey -> { dimId, x, y, z, level, blockId }
const activeWorldLights = new Map();

// Per-player & dropped-item trackers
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
// 2. Underwater Audio & Particle Feedback Helpers
// ---------------------------------------------------------------------------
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
// 3. Event Subscriptions (Spawn Sweep & Disconnect Cleanup)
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
  submergedFlameState.delete(playerId);
});

function getDroppedItemStack(entity) {
  try {
    if (!entity || !entity.isValid || entity.typeId !== "minecraft:item") return null;
    return entity.getComponent("minecraft:item")?.itemStack ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 4. Voxel Selection with Velocity Lead-Ahead & Falling Block Safety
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

  if (lead && canClaimVoxel(dim, dimId, bx, primaryY, bz, hazards)) {
    const lx = bx + lead.dx;
    const ly = primaryY + lead.dy;
    const lz = bz + lead.dz;
    if (canClaimVoxel(dim, dimId, lx, ly, lz, hazards)) {
      return { x: lx, y: ly, z: lz, level: baseLevel };
    }
  }

  if (canClaimVoxel(dim, dimId, bx, primaryY, bz, hazards)) {
    return { x: bx, y: primaryY, z: bz, level: baseLevel };
  }
  if (canClaimVoxel(dim, dimId, bx, secondaryY, bz, hazards)) {
    return { x: bx, y: secondaryY, z: bz, level: baseLevel };
  }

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
// 5. Main Per-Tick Pooled Lighting Loop
// ---------------------------------------------------------------------------
system.runInterval(() => {
  const players = world.getAllPlayers();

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

    const equippable = player.getComponent("minecraft:equippable");
    const mainItem = equippable?.getEquipment(EquipmentSlot.Mainhand);
    const offItem = equippable?.getEquipment(EquipmentSlot.Offhand);

    const dim = player.dimension;
    const bx = Math.floor(player.location.x);
    const by = Math.floor(player.location.y);
    const bz = Math.floor(player.location.z);
    const submergedHead = isWaterAt(dim, bx, by + 1, bz);

    const mainSource = mainItem ? RADIANCE_SOURCES[mainItem.typeId] : null;
    const offSource = offItem ? RADIANCE_SOURCES[offItem.typeId] : null;

    // Underwater Extinguish "Fizz" & Smoke Puff + Resurface Relight Cue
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

    // Compute max effective radiance across Main Hand and Off-Hand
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

    // Dropped Torch Ravine & Cave Shaft Illumination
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

  // Reconcile Global Pooled World Lights
  let poolChanged = false;

  for (const [key, prevRecord] of activeWorldLights.entries()) {
    if (!desiredPool.has(key)) {
      clearManagedBlock(prevRecord);
      activeWorldLights.delete(key);
      poolChanged = true;
    }
  }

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