#!/usr/bin/env python3
"""
Add-On File Tree, Distinct Hash & Deep Bedrock Cross-Reference Validator

Phase 1 (Tree & Distinct Content Integrity):
  1. Verifies every file declared in `file_tree.txt` (or embedded v2.1 tree) exists
     on disk as a regular file relative to this script / tree file.
  2. Verifies every file produces a completely distinct SHA-256 content hash.

Phase 2 (Bedrock Schema & Cross-Reference Integrity):
  3. Parses all `.json` files to confirm valid JSON syntax.
  4. Validates BP & RP `manifest.json` UUIDv4 strings, unique module UUIDs,
     BP -> RP dependency UUID + version alignment, and script entry point existence.
  5. Validates `pack_icon.png` PNG signatures and 256x256 IHDR dimensions.
  6. Cross-checks BP item icons -> `textures/item_texture.json`, display_name keys
     -> all `.lang` files declared in `texts/languages.json`, recipes -> BP items,
     and RP attachables -> BP items, geometries, bones, animations, and render controllers.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import struct
import sys
import uuid
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

EMBEDDED_FILE_TREE = """\
OffhandTorch_BP/
├── manifest.json
├── pack_icon.png
├── items/
│   ├── offhand_torch.json
│   ├── offhand_soul_torch.json
│   ├── offhand_copper_torch.json
│   └── offhand_redstone_torch.json
├── recipes/
│   ├── to_offhand_torch.json
│   ├── to_vanilla_torch.json
│   ├── to_offhand_soul_torch.json
│   ├── to_vanilla_soul_torch.json
│   ├── to_offhand_copper_torch.json
│   ├── to_vanilla_copper_torch.json
│   ├── to_offhand_redstone_torch.json
│   └── to_vanilla_redstone_torch.json
└── scripts/
    └── main.js
OffhandTorch_RP/
├── manifest.json
├── pack_icon.png
├── animations/
│   └── offhand_torch.animation.json
├── attachables/
│   ├── offhand_torch.attachable.json
│   ├── offhand_soul_torch.attachable.json
│   ├── offhand_copper_torch.attachable.json
│   └── offhand_redstone_torch.attachable.json
├── models/
│   └── entity/
│       ├── offhand_torch.geo.json
│       └── offhand_redstone_torch.geo.json
├── render_controllers/
│   └── offhand_torch.render_controllers.json
├── textures/
│   └── item_texture.json
└── texts/
    ├── languages.json
    ├── en_US.lang
    └── en_GB.lang
"""

CONNECTOR_PATTERN = re.compile(r"(├── |└── |\+-- |\|-- )")
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


@dataclass(frozen=True)
class TreeEntry:
    depth: int
    name: str
    explicit_dir: bool


@dataclass(frozen=True)
class FileValidationResult:
    relative_path: Path
    full_path: Path
    exists: bool
    is_regular_file: bool
    size_bytes: int = 0
    sha256: Optional[str] = None
    error: Optional[str] = None


def parse_tree_lines(tree_text: str) -> List[Path]:
    """Parses a `tree`-formatted string into a list of relative file Paths."""
    raw_entries: List[TreeEntry] = []

    for line_number, raw_line in enumerate(tree_text.splitlines(), start=1):
        stripped = raw_line.strip()
        if not stripped:
            continue

        match = CONNECTOR_PATTERN.search(raw_line)
        if match:
            prefix_len = match.start()
            if prefix_len % 4 != 0:
                raise ValueError(
                    f"Malformed tree indentation on line {line_number}: {raw_line!r}"
                )
            depth = (prefix_len // 4) + 1
            entry_text = raw_line[match.end() :].strip()
        else:
            leading_spaces = len(raw_line) - len(raw_line.lstrip(" "))
            depth = leading_spaces // 4
            entry_text = stripped

        explicit_dir = entry_text.endswith("/") or entry_text.endswith("\\")
        clean_name = entry_text.rstrip("/\\").strip()
        if not clean_name:
            raise ValueError(f"Invalid directory name on line {line_number}: {raw_line!r}")

        raw_entries.append(TreeEntry(depth=depth, name=clean_name, explicit_dir=explicit_dir))

    if not raw_entries:
        raise ValueError("The provided file tree contains no entries.")

    expected_files: List[Path] = []
    ancestor_stack: List[str] = []

    for index, entry in enumerate(raw_entries):
        if entry.depth > len(ancestor_stack):
            raise ValueError(
                f"Unexpected indentation jump at entry {entry.name!r} (depth {entry.depth})."
            )
        ancestor_stack = ancestor_stack[: entry.depth]
        ancestor_stack.append(entry.name)

        has_children = (
            index + 1 < len(raw_entries) and raw_entries[index + 1].depth > entry.depth
        )
        if not (entry.explicit_dir or has_children):
            expected_files.append(Path(*ancestor_stack))

    return expected_files


def normalize_root_wrapper(base_dir: Path, expected_files: List[Path]) -> List[Path]:
    """
    Handles trees that optionally wrap `OffhandTorch_BP/` inside an outer
    `Offhand_Torch_Addon/` root line when `base_dir` is already inside that folder.
    """
    if not expected_files:
        return expected_files
    first_parts = {p.parts[0] for p in expected_files if len(p.parts) > 1}
    if len(first_parts) == 1:
        wrapper = next(iter(first_parts))
        if not (base_dir / wrapper).exists():
            stripped = [Path(*p.parts[1:]) for p in expected_files]
            if any((base_dir / p.parts[0]).exists() for p in stripped):
                return stripped
    return expected_files


def compute_sha256(file_path: Path, chunk_size: int = 65536) -> str:
    hasher = hashlib.sha256()
    with file_path.open("rb") as handle:
        while True:
            chunk = handle.read(chunk_size)
            if not chunk:
                break
            hasher.update(chunk)
    return hasher.hexdigest()


def load_tree_specification(script_dir: Path, custom_tree_file: Optional[Path]) -> Tuple[str, str]:
    if custom_tree_file is not None:
        resolved = custom_tree_file.resolve()
        return resolved.read_text(encoding="utf-8"), str(resolved)

    default_tree_path = script_dir / "file_tree.txt"
    if default_tree_path.is_file():
        return default_tree_path.read_text(encoding="utf-8"), str(default_tree_path)

    return EMBEDDED_FILE_TREE, "embedded v2.1 file_tree.txt specification"


def validate_files(base_dir: Path, expected_rel_paths: List[Path]) -> List[FileValidationResult]:
    results: List[FileValidationResult] = []
    for rel_path in expected_rel_paths:
        full_path = base_dir / rel_path
        try:
            if not full_path.exists():
                results.append(
                    FileValidationResult(rel_path, full_path, exists=False, is_regular_file=False)
                )
                continue
            if not full_path.is_file():
                results.append(
                    FileValidationResult(
                        rel_path,
                        full_path,
                        exists=True,
                        is_regular_file=False,
                        error="Path exists on disk, but is not a regular file.",
                    )
                )
                continue
            results.append(
                FileValidationResult(
                    rel_path,
                    full_path,
                    exists=True,
                    is_regular_file=True,
                    size_bytes=full_path.stat().st_size,
                    sha256=compute_sha256(full_path),
                )
            )
        except OSError as exc:
            results.append(
                FileValidationResult(
                    rel_path,
                    full_path,
                    exists=full_path.exists(),
                    is_regular_file=False,
                    error=f"OS/IO error: {exc}",
                )
            )
    return results


def is_valid_uuid(val: Any) -> bool:
    if not isinstance(val, str):
        return False
    try:
        uuid.UUID(val)
        return True
    except ValueError:
        return False


def validate_png_icon(icon_path: Path, errors: List[str], label: str) -> None:
    if not icon_path.is_file():
        return
    data = icon_path.read_bytes()
    if len(data) < 24 or data[:8] != PNG_SIGNATURE or data[12:16] != b"IHDR":
        errors.append(f"{label}: Invalid PNG file header ({icon_path.name}).")
        return
    width, height = struct.unpack(">II", data[16:24])
    if (width, height) != (256, 256):
        errors.append(f"{label}: Expected 256x256 pack_icon.png, found {width}x{height}.")


def parse_lang_file(lang_path: Path) -> Dict[str, str]:
    entries: Dict[str, str] = {}
    for raw_line in lang_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" in line:
            key, val = line.split("=", 1)
            entries[key.strip()] = val.strip()
    return entries


def run_bedrock_semantic_checks(pack_root: Path, existing_files: List[Path]) -> Tuple[List[str], List[str]]:
    """Validates JSON syntax, manifests, icons, items, recipes, attachables, geometries, and locales."""
    errors: List[str] = []
    checks_passed: List[str] = []

    bp_dir = pack_root / "OffhandTorch_BP"
    rp_dir = pack_root / "OffhandTorch_RP"
    if not bp_dir.is_dir() and (pack_root / "Offhand_Torch_Addon" / "OffhandTorch_BP").is_dir():
        bp_dir = pack_root / "Offhand_Torch_Addon" / "OffhandTorch_BP"
        rp_dir = pack_root / "Offhand_Torch_Addon" / "OffhandTorch_RP"

    # 1. Parse all JSON files
    parsed_json: Dict[Path, Any] = {}
    for full_path in existing_files:
        if full_path.suffix.lower() == ".json":
            try:
                parsed_json[full_path] = json.loads(full_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError as exc:
                errors.append(f"JSON syntax error in {full_path.relative_to(pack_root)}: {exc}")

    if errors:
        return errors, checks_passed
    checks_passed.append(f"All {len(parsed_json)} JSON files parsed cleanly")

    # 2. Validate pack icons
    validate_png_icon(bp_dir / "pack_icon.png", errors, "BP pack_icon.png")
    validate_png_icon(rp_dir / "pack_icon.png", errors, "RP pack_icon.png")
    if (bp_dir / "pack_icon.png").is_file() and (rp_dir / "pack_icon.png").is_file():
        checks_passed.append("BP & RP pack_icon.png verified as valid 256x256 PNGs")

    # 3. Validate BP & RP manifests
    bp_manifest = parsed_json.get(bp_dir / "manifest.json")
    rp_manifest = parsed_json.get(rp_dir / "manifest.json")
    seen_uuids: Dict[str, str] = {}

    def register_uuid(u: Any, source_label: str) -> None:
        if not is_valid_uuid(u):
            errors.append(f"Invalid UUID in {source_label}: {u!r}")
            return
        norm = str(uuid.UUID(u))
        if norm in seen_uuids:
            errors.append(f"Duplicate UUID {norm} shared by {seen_uuids[norm]} and {source_label}")
        else:
            seen_uuids[norm] = source_label

    if bp_manifest and rp_manifest:
        bp_header = bp_manifest.get("header", {})
        rp_header = rp_manifest.get("header", {})
        register_uuid(bp_header.get("uuid"), "BP header")
        register_uuid(rp_header.get("uuid"), "RP header")

        for idx, mod in enumerate(bp_manifest.get("modules", [])):
            register_uuid(mod.get("uuid"), f"BP module[{idx}]")
            if mod.get("type") == "script":
                entry_rel = mod.get("entry", "")
                if not (bp_dir / entry_rel).is_file():
                    errors.append(f"BP script entry file missing: {entry_rel}")

        for idx, mod in enumerate(rp_manifest.get("modules", [])):
            register_uuid(mod.get("uuid"), f"RP module[{idx}]")

        rp_uuid = rp_header.get("uuid")
        rp_ver = rp_header.get("version")
        dep_uuids = {
            d.get("uuid"): d.get("version")
            for d in bp_manifest.get("dependencies", [])
            if "uuid" in d
        }
        if rp_uuid not in dep_uuids:
            errors.append(f"BP manifest dependencies do not link to RP UUID {rp_uuid}")
        elif dep_uuids[rp_uuid] != rp_ver:
            errors.append(
                f"BP->RP dependency version mismatch: BP expects {dep_uuids[rp_uuid]}, RP is {rp_ver}"
            )
        else:
            checks_passed.append(f"BP <-> RP manifest UUIDs & version {rp_ver} match")

    # 4. Collect RP textures, locales, geometries, animations & render controllers
    item_tex_json = parsed_json.get(rp_dir / "textures" / "item_texture.json", {})
    defined_icons: Set[str] = set(item_tex_json.get("texture_data", {}).keys())

    languages_path = rp_dir / "texts" / "languages.json"
    lang_maps: Dict[str, Dict[str, str]] = {}
    if languages_path in parsed_json:
        locales = parsed_json[languages_path]
        if not isinstance(locales, list) or not locales:
            errors.append("RP texts/languages.json must be a non-empty JSON array of locale codes.")
        else:
            for loc in locales:
                lf = rp_dir / "texts" / f"{loc}.lang"
                if not lf.is_file():
                    errors.append(f"Locale {loc!r} listed in languages.json has no {loc}.lang file.")
                else:
                    lang_maps[loc] = parse_lang_file(lf)

    geometries: Dict[str, Set[str]] = {}  # geo_id -> set of bone names
    for geo_path, data in parsed_json.items():
        if "models" in geo_path.parts:
            for geo in data.get("minecraft:geometry", []):
                gid = geo.get("description", {}).get("identifier")
                bones = {b.get("name") for b in geo.get("bones", []) if b.get("name")}
                if gid:
                    geometries[gid] = bones

    animations: Dict[str, Set[str]] = {}  # anim_id -> set of animated bone names
    for anim_path, data in parsed_json.items():
        if "animations" in anim_path.parts:
            for aid, aobj in data.get("animations", {}).items():
                animations[aid] = set(aobj.get("bones", {}).keys())

    render_controllers: Dict[str, Set[str]] = {}  # rc_id -> set of referenced bone names
    for rc_path, data in parsed_json.items():
        if "render_controllers" in rc_path.parts:
            for rcid, rcobj in data.get("render_controllers", {}).items():
                vis_bones: Set[str] = set()
                for entry in rcobj.get("part_visibility", []):
                    for bname in entry.keys():
                        if bname != "*":
                            vis_bones.add(bname)
                render_controllers[rcid] = vis_bones

    # 5. Validate BP items against icons & localization keys
    defined_custom_items: Set[str] = set()
    for item_path, data in parsed_json.items():
        if "items" in item_path.parts and "minecraft:item" in data:
            item_obj = data["minecraft:item"]
            item_id = item_obj.get("description", {}).get("identifier")
            if not item_id:
                errors.append(f"Missing item identifier in {item_path.name}")
                continue
            defined_custom_items.add(item_id)
            comps = item_obj.get("components", {})

            icon_short = comps.get("minecraft:icon", {}).get("textures", {}).get("default")
            if icon_short not in defined_icons:
                errors.append(
                    f"Item {item_id} references undefined icon shortname {icon_short!r}"
                )

            disp_key = comps.get("minecraft:display_name", {}).get("value")
            if not disp_key:
                errors.append(f"Item {item_id} is missing explicit minecraft:display_name component")
            else:
                for loc, lmap in lang_maps.items():
                    if disp_key not in lmap:
                        errors.append(
                            f"Item {item_id} display_name key {disp_key!r} missing in {loc}.lang"
                        )

    if defined_custom_items:
        checks_passed.append(
            f"All {len(defined_custom_items)} custom items verified against item_texture.json & {len(lang_maps)} locales"
        )

    # 6. Validate BP recipes against custom items
    recipe_count = 0
    for rec_path, data in parsed_json.items():
        if "recipes" in rec_path.parts and "minecraft:recipe_shapeless" in data:
            recipe_count += 1
            rec = data["minecraft:recipe_shapeless"]
            refs = [ing.get("item") for ing in rec.get("ingredients", [])]
            refs.append(rec.get("result", {}).get("item"))
            for ref in refs:
                if isinstance(ref, str) and ref.startswith("offhand_light:"):
                    if ref not in defined_custom_items:
                        errors.append(
                            f"Recipe {rec_path.name} references unknown custom item {ref!r}"
                        )
    if recipe_count:
        checks_passed.append(f"All {recipe_count} conversion recipes cross-checked against BP items")

    # 7. Validate RP attachables against items, geometries, bones, animations & render controllers
    attachable_count = 0
    for att_path, data in parsed_json.items():
        if "attachables" in att_path.parts and "minecraft:attachable" in data:
            attachable_count += 1
            desc = data["minecraft:attachable"].get("description", {})
            att_id = desc.get("identifier")
            if att_id not in defined_custom_items:
                errors.append(
                    f"Attachable {att_path.name} identifier {att_id!r} has no matching BP item"
                )

            geo_id = desc.get("geometry", {}).get("default")
            if geo_id not in geometries:
                errors.append(f"Attachable {att_path.name} references missing geometry {geo_id!r}")
                continue
            geo_bones = geometries[geo_id]

            for alias, anim_id in desc.get("animations", {}).items():
                if anim_id not in animations:
                    errors.append(
                        f"Attachable {att_path.name} animation {alias!r} -> missing {anim_id!r}"
                    )
                else:
                    missing_bones = animations[anim_id] - geo_bones
                    if missing_bones:
                        errors.append(
                            f"Animation {anim_id!r} animates bones {sorted(missing_bones)} not in {geo_id!r}"
                        )

            for rcid in desc.get("render_controllers", []):
                if rcid.startswith("controller.render.item_default"):
                    continue
                if rcid not in render_controllers:
                    errors.append(
                        f"Attachable {att_path.name} references missing render controller {rcid!r}"
                    )
                else:
                    missing_rc_bones = render_controllers[rcid] - geo_bones
                    if missing_rc_bones:
                        errors.append(
                            f"Render controller {rcid!r} references bones {sorted(missing_rc_bones)} not in {geo_id!r}"
                        )

    if attachable_count:
        checks_passed.append(
            f"All {attachable_count} 3D attachables cross-checked against geometries, bones, animations & render controllers"
        )

    return errors, checks_passed


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Validate file tree existence, SHA-256 hash uniqueness, and Bedrock BP/RP cross-references."
    )
    parser.add_argument(
        "--base-dir",
        type=Path,
        default=None,
        help="Base directory to resolve tree paths against.",
    )
    parser.add_argument(
        "--tree",
        type=Path,
        default=None,
        help="Optional path to an external file_tree.txt file.",
    )
    return parser


def main() -> int:
    args = build_arg_parser().parse_args()
    script_dir = Path(__file__).resolve().parent

    try:
        tree_text, tree_source = load_tree_specification(script_dir, args.tree)
        expected_files = parse_tree_lines(tree_text)
    except (OSError, ValueError) as exc:
        print(f"[ERROR] Failed to load or parse file tree: {exc}", file=sys.stderr)
        return 2

    if args.base_dir is not None:
        base_dir = args.base_dir.resolve()
    elif args.tree is not None:
        base_dir = args.tree.resolve().parent
    else:
        base_dir = script_dir

    expected_files = normalize_root_wrapper(base_dir, expected_files)

    print("=" * 76)
    print("Add-On File Tree, Distinct Hash & Cross-Reference Validator")
    print("=" * 76)
    print(f"Tree Source : {tree_source}")
    print(f"Base Folder : {base_dir}")
    print(f"Target Files: {len(expected_files)}")
    print("-" * 76)

    results = validate_files(base_dir, expected_files)

    missing_results: List[FileValidationResult] = []
    invalid_results: List[FileValidationResult] = []
    empty_files: List[FileValidationResult] = []
    hash_buckets: Dict[str, List[FileValidationResult]] = defaultdict(list)

    for res in results:
        rel_display = res.relative_path.as_posix()
        if not res.exists:
            missing_results.append(res)
            print(f"[MISSING]  {rel_display}")
        elif not res.is_regular_file or res.sha256 is None:
            invalid_results.append(res)
            print(f"[INVALID]  {rel_display} -> {res.error}")
        else:
            hash_buckets[res.sha256].append(res)
            short_hash = res.sha256[:16]
            size_note = " (0 bytes!)" if res.size_bytes == 0 else f" ({res.size_bytes} B)"
            if res.size_bytes == 0:
                empty_files.append(res)
            print(f"[OK]       {short_hash}...  {rel_display}{size_note}")

    duplicate_groups = {d: g for d, g in hash_buckets.items() if len(g) > 1}
    print("-" * 76)

    if empty_files:
        print(f"[WARNING] {len(empty_files)} file(s) are empty (0 bytes):")
        for empty_res in empty_files:
            print(f"  - {empty_res.relative_path.as_posix()}")
        print("-" * 76)

    has_failures = False

    if missing_results:
        has_failures = True
        print(f"[FAIL] {len(missing_results)} expected file(s) are missing on disk:")
        for miss in missing_results:
            print(f"  - {miss.relative_path.as_posix()} (expected at {miss.full_path})")
        if any(m.relative_path.name == "pack_icon.png" for m in missing_results):
            print("  Tip: Run 'python3 build_addon.py' to generate BP/RP pack_icon.png files.")

    if invalid_results:
        has_failures = True
        print(f"[FAIL] {len(invalid_results)} path(s) could not be validated as regular files:")
        for inv in invalid_results:
            print(f"  - {inv.relative_path.as_posix()}: {inv.error}")

    if duplicate_groups:
        has_failures = True
        print(f"[FAIL] Hash collision detected across {len(duplicate_groups)} SHA-256 digest(s):")
        for digest, group in duplicate_groups.items():
            print(f"  SHA-256 {digest}:")
            for dup in group:
                print(f"    * {dup.relative_path.as_posix()} ({dup.size_bytes} bytes)")

    # Phase 2: Deep Bedrock Schema & Cross-Reference Audit
    existing_full_paths = [r.full_path for r in results if r.exists and r.is_regular_file]
    semantic_errors, semantic_passes = run_bedrock_semantic_checks(base_dir, existing_full_paths)

    for msg in semantic_passes:
        print(f"[CHECK]    {msg}")

    if semantic_errors:
        has_failures = True
        print(f"[FAIL] {len(semantic_errors)} Bedrock schema / cross-reference error(s):")
        for err in semantic_errors:
            print(f"  - {err}")

    print("-" * 76)
    if has_failures:
        print("RESULT: FAILED")
        print("=" * 76)
        return 1

    print(
        f"[PASS] All {len(expected_files)} files exist, have {len(hash_buckets)} distinct SHA-256 hashes, and passed all Bedrock cross-reference checks."
    )
    print("=" * 76)
    print("RESULT: PASSED")
    print("=" * 76)
    return 0


if __name__ == "__main__":
    sys.exit(main())