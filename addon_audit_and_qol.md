# Off-Hand Torch Add-On (`v2.1.0`): Audit Resolution & Survival Guide

Every packaging gap, engine edge case, visual UV bug, and quality-of-life feature identified in the audit has now been implemented in **`v2.1.0`** across **29 distinct validated files**.

---

## 1. Completed Fixes & Engine Improvements

### A. Packaging, Icons & Multi-Locale Support
* **`languages.json` + `en_US.lang` + `en_GB.lang`:** Added `OffhandTorch_RP/texts/languages.json` registering both US and British/Commonwealth English locales, paired with explicit `"minecraft:display_name"` components on every custom item so raw translation keys never leak into tooltips.
* **Procedural `256x256` Pack Icons (`build_addon.py`):** Added a zero-dependency Python builder that generates distinct `256x256` pixel-art icons (`OffhandTorch_BP/pack_icon.png` with an amber-gold border and `OffhandTorch_RP/pack_icon.png` with a soul-cyan border), runs the full validator, and outputs `Offhand_Torch_v2.1.mcaddon`.

### B. Double-Sneak Swap, Empty-Hand Retrieve & Tunnel/Touch Support
* **Works Anywhere (Even in $1 \times 2$ Tunnels & on Mobile):** Tapping **Sneak twice** within $0.4\text{ s}$ ($8\text{ ticks}$) triggers an intelligent swap with subtle `armor.equip_generic` / `fire.ignite` audio feedback:
  1. **Holding a Torch in Main Hand:** Equips or merges it into your off-hand as a 3D attachable (and returns any previous Shield/Totem/Torch cleanly to your main hand).
  2. **Empty Main Hand + Torch in Off-Hand:** Pulls your off-hand torch stack directly back into your main hand as a **vanilla stackable torch** so you can immediately place torches on cave walls.
  3. **Holding a Shield / Totem / Map in Main Hand + Torch in Off-Hand:** Swaps your Shield directly into your off-hand and returns the vanilla torch stack to your main hand.
  4. **Speed-Bridging & Combat Safe:** Crouching twice while holding a Pickaxe, Sword, Bow, or Building Blocks purposefully does **not** unequip your off-hand torch.
* **Open-Air Right-Click / Long-Press Retained:** Looking into open air ($> 6$ blocks) and pressing Use still works as a fast secondary shortcut.

### C. Zero Inventory Fragmentation (Death, Drops & Inventory Sweep)
* **Instant Death & Drop Normalization:** Subscribes to `world.afterEvents.entitySpawn` (plus a continuous ground scan) so any `offhand_light:*` dropped on death or tossed from the off-hand slot converts on tick 0 into a vanilla `minecraft:*_torch` item stack preserving its velocity arc.
* **Grace-Window Inventory Normalization:** Any `offhand_light:*` left sitting in a regular hotbar or inventory slot automatically converts back into a vanilla stackable torch after a $10\text{-second}$ drag-and-drop grace window—keeping manual 2×2 crafting drag-and-drop functional while ensuring chests and vanilla recipes (Lanterns, Repeaters, Comparators) never break.

### D. Dual-Material 3D Torch Models (No UV "Stick Fins", Natural Wood Shading)
* **Cropped Flame Planes & Dedicated Redstone Bulb Geometry:** `offhand_torch.geo.json` and `offhand_redstone_torch.geo.json` split the mesh into `torch_handle` and `torch_flame` bones with flame UVs strictly cropped above the wooden shaft.
* **Dual Render Controllers:** `offhand_torch.render_controllers.json` renders `torch_handle` with `entity_alphatest` (natural ambient cave shading on the wood) and `torch_flame` with `entity_emissive_alpha` (fullbright glowing ember tip and shimmering flame).

### E. Multiplayer Coordinate Pooling, Falling Gravel Safety & Sprinting Lead-Ahead
* **Global $\max(\text{lightLevel})$ Coordinate Pool:** Computes all desired light coordinates across every player and dropped torch each tick before reconciling block changes—eliminating multiplayer light-stealing flicker when players share boats or cross paths, while never overwriting pre-existing Adventure Map `light_block` placements.
* **Falling Sand & Gravel Protection:** Detects descending `minecraft:falling_block` entities and yields those voxels so disturbed cave gravel solidifies normally on the floor instead of breaking into items.
* **Velocity Lead-Ahead:** Offsets the light block 1 voxel ahead along `player.getVelocity()` while sprinting, boating, or Elytra gliding so you never outrun the front edge of your light cone.

---

## 2. Supported Dynamic Light Sources (`v2.1.0`)

Holding any of these items in your **Off-Hand** or **Main Hand** (emitting $\max(\text{mainHand}, \text{offHand})$)—or **tossing them down a dark ravine**—emits native voxel radiance:

| Light Level | Supported Items | 3D Off-Hand Model | Underwater Behavior |
| :---: | :--- | :---: | :--- |
| **$15$** | Lantern, All Copper Lanterns, Glowstone, Shroomlight, Sea Lantern, Froglights, Beacon | Main-Hand / Dropped | Water-safe (lights nearby air pockets) |
| **$15$** | Lava Bucket, Jack o'Lantern | Main-Hand / Dropped | Extinguishes with smoke & `random.fizz` |
| **$14$** | **Torch**, **Copper Torch** | **Yes (3D Left-Hand)** | Extinguishes with smoke & `random.fizz`; relights on surfacing |
| **$14$** | End Rod, Glow Berries | Main-Hand / Dropped | Water-safe |
| **$10$** | **Soul Torch** | **Yes (3D Left-Hand)** | Extinguishes with smoke & `random.fizz`; relights on surfacing |
| **$10$** | Blaze Rod | Main-Hand / Dropped | Extinguishes with smoke & `random.fizz` |
| **$10$** | Soul Lantern, Glowstone Dust | Main-Hand / Dropped | Water-safe |
| **$7$** | **Redstone Torch** | **Yes (3D Bulb Left-Hand)** | Turns off silently underwater |
| **$7$** | Magma Cream, Glow Ink Sac | Main-Hand / Dropped | Water-safe |

---

## 3. Build, Validate & Package Commands

From your add-on workspace directory:

```bash
# 1. Generate distinct 256x256 BP/RP pack_icon.png files, run full validation, and build Offhand_Torch_v2.1.mcaddon
python3 build_addon.py

# 2. Or run the tree, distinct-hash, and Bedrock cross-reference validator standalone anytime
python3 validate_addon.py --tree file_tree.txt
```