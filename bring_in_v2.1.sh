#!/usr/bin/env bash
# ==============================================================================
# Off-Hand Torch Radiance (v2.1.0) - File Organizer, Icon Builder & Validator
#
# Compatible with macOS Bash 3.2+ and Linux Bash.
#
# Usage:
#   ./bring_in.sh          # Copies downloaded files into place & validates
#   ./bring_in.sh --move   # Moves downloaded files into place (tidies root dir)
# ==============================================================================

set -euo pipefail

# Always run relative to the directory containing this script
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

MODE="copy"
if [[ "${1:-}" == "--move" ]]; then
  MODE="move"
fi

echo "============================================================================"
echo "Assembling Off-Hand Torch Add-On v2.1.0 (${MODE} mode)"
echo "Working Directory: ${SCRIPT_DIR}"
echo "============================================================================"

# 1. Create required Behavior Pack & Resource Pack directory hierarchy
mkdir -p \
  "OffhandTorch_BP/items" \
  "OffhandTorch_BP/recipes" \
  "OffhandTorch_BP/scripts" \
  "OffhandTorch_RP/animations" \
  "OffhandTorch_RP/attachables" \
  "OffhandTorch_RP/models/entity" \
  "OffhandTorch_RP/render_controllers" \
  "OffhandTorch_RP/textures" \
  "OffhandTorch_RP/texts"

# Clean up any macOS Finder metadata inside the pack folders
find "OffhandTorch_BP" "OffhandTorch_RP" -name ".DS_Store" -delete 2>/dev/null || true

MISSING_COUNT=0
PLACED_COUNT=0

# Helper function to place a downloaded source file into its target path
place_file() {
  local src="$1"
  local dst="$2"

  if [[ -f "$src" ]]; then
    if [[ "$MODE" == "move" ]]; then
      mv -f "$src" "$dst"
      printf "[MOVED]   %-66s -> %s\n" "$src" "$dst"
    else
      cp -f "$src" "$dst"
      printf "[COPIED]  %-66s -> %s\n" "$src" "$dst"
    fi
    PLACED_COUNT=$((PLACED_COUNT + 1))
  elif [[ -f "$dst" ]]; then
    printf "[EXISTS]  %s (source '%s' already moved)\n" "$dst" "$src"
  else
    printf "[MISSING] Source '%s' not found for target '%s'\n" "$src" "$dst" >&2
    MISSING_COUNT=$((MISSING_COUNT + 1))
  fi
}

# 2. Place root v2.1 tooling, specification, and documentation files
place_file "add_on_v2_1_file_tree_specification.txt"                         "file_tree.txt"
place_file "add_on_file_tree_hash_schema_and_cross_reference_validator.py"   "validate_addon.py"
place_file "procedural_pack_icon_generator_and_mcaddon_packager.py"          "build_addon.py"
place_file "add_on_v2_1_technical_audit_resolution_and_guide.md"             "addon_audit_and_qol.md"

# 3. Place Behavior Pack (OffhandTorch_BP) files
place_file "behavior_pack_manifest_v2_1_0.json"                              "OffhandTorch_BP/manifest.json"
place_file "off_hand_standard_torch_item.json"                               "OffhandTorch_BP/items/offhand_torch.json"
place_file "off_hand_soul_torch_item.json"                                   "OffhandTorch_BP/items/offhand_soul_torch.json"
place_file "off_hand_copper_torch_item.json"                                 "OffhandTorch_BP/items/offhand_copper_torch.json"
place_file "off_hand_redstone_torch_item.json"                               "OffhandTorch_BP/items/offhand_redstone_torch.json"

place_file "recipe_torch_to_off_hand_torch.json"                             "OffhandTorch_BP/recipes/to_offhand_torch.json"
place_file "recipe_off_hand_torch_to_vanilla_torch.json"                     "OffhandTorch_BP/recipes/to_vanilla_torch.json"
place_file "recipe_soul_torch_to_off_hand_soul_torch.json"                   "OffhandTorch_BP/recipes/to_offhand_soul_torch.json"
place_file "recipe_off_hand_soul_torch_to_vanilla_soul_torch.json"           "OffhandTorch_BP/recipes/to_vanilla_soul_torch.json"
place_file "recipe_copper_torch_to_off_hand_copper_torch.json"               "OffhandTorch_BP/recipes/to_offhand_copper_torch.json"
place_file "recipe_off_hand_copper_torch_to_vanilla_copper_torch.json"       "OffhandTorch_BP/recipes/to_vanilla_copper_torch.json"
place_file "recipe_redstone_torch_to_off_hand_redstone_torch.json"           "OffhandTorch_BP/recipes/to_offhand_redstone_torch.json"
place_file "recipe_off_hand_redstone_torch_to_vanilla_redstone_torch.json"   "OffhandTorch_BP/recipes/to_vanilla_redstone_torch.json"

place_file "dynamic_radiance_swap_pooling_controller_v2_1_0.js"              "OffhandTorch_BP/scripts/main.js"

# 4. Place Resource Pack (OffhandTorch_RP) files
place_file "resource_pack_manifest_v2_1_0.json"                              "OffhandTorch_RP/manifest.json"
place_file "off_hand_main_hand_torch_animations_with_subtle_flame_shimmer.json" "OffhandTorch_RP/animations/offhand_torch.animation.json"

place_file "standard_torch_3d_attachable.json"                               "OffhandTorch_RP/attachables/offhand_torch.attachable.json"
place_file "soul_torch_3d_attachable.json"                                   "OffhandTorch_RP/attachables/offhand_soul_torch.attachable.json"
place_file "copper_torch_3d_attachable.json"                                 "OffhandTorch_RP/attachables/offhand_copper_torch.attachable.json"
place_file "redstone_torch_3d_attachable.json"                               "OffhandTorch_RP/attachables/offhand_redstone_torch.attachable.json"

place_file "3d_flame_torch_geometry_cropped_uvs_shaded_handle_emissive_flame.json" "OffhandTorch_RP/models/entity/offhand_torch.geo.json"
place_file "3d_redstone_torch_geometry_3d_glowing_bulb_shaded_handle.json"  "OffhandTorch_RP/models/entity/offhand_redstone_torch.geo.json"

place_file "dual_material_torch_render_controllers.json"                     "OffhandTorch_RP/render_controllers/offhand_torch.render_controllers.json"
place_file "item_texture_atlas_mapping.json"                                 "OffhandTorch_RP/textures/item_texture.json"

place_file "supported_languages_catalog.json"                                "OffhandTorch_RP/texts/languages.json"
place_file "us_english_localization.md"                                      "OffhandTorch_RP/texts/en_US.lang"
place_file "uk_and_commonwealth_english_localization.md"                     "OffhandTorch_RP/texts/en_GB.lang"

echo "----------------------------------------------------------------------------"
if [[ "$MISSING_COUNT" -gt 0 ]]; then
  echo "[ERROR] ${MISSING_COUNT} required source file(s) could not be found." >&2
  exit 1
fi
echo "[DONE] Placed ${PLACED_COUNT} file(s). Generating icons, validating & packaging..."
echo "----------------------------------------------------------------------------"

# 5. Generate both 256x256 pack_icon.png files, run validate_addon.py --tree file_tree.txt,
#    and build Offhand_Torch_v2.1.mcaddon
python3 build_addon.py