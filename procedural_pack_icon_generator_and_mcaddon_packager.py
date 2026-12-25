#!/usr/bin/env python3
"""
Off-Hand Torch Radiance - Icon Generator & .mcaddon Packager

1. Generates distinct, valid 256x256 pixel-art `pack_icon.png` files for both
   `OffhandTorch_BP/` and `OffhandTorch_RP/` using only Python's standard library
   (`struct` + `zlib` — zero external dependencies).
2. Runs the validator suite (`validate_addon.py` or `add_on_file_tree_and_hash_validator.py`)
   if present alongside this script.
3. Packages `OffhandTorch_BP/` and `OffhandTorch_RP/` into `Offhand_Torch_v2.1.mcaddon`.
"""

from __future__ import annotations

import struct
import subprocess
import sys
import zipfile
import zlib
from pathlib import Path
from typing import Dict, Tuple

RGBA = Tuple[int, int, int, int]

# 16x16 pixel-art canvas upscaled 16x -> crisp 256x256 Bedrock pack icon
BP_GRID = [
    "BBBBBBBBBBBBBBBB",
    "B..............B",
    "B......YY......B",
    "B.....YWWY.....B",
    "B.....YWWY.....B",
    "B.....OYYO.....B",
    "B......OO......B",
    "B......EE......B",
    "B......SS......B",
    "B......SD......B",
    "B......SS......B",
    "B......SD......B",
    "B......SS......B",
    "B......SD...AA.B",
    "B...........AA.B",
    "BBBBBBBBBBBBBBBB",
]

RP_GRID = [
    "RRRRRRRRRRRRRRRR",
    "R..............R",
    "R......CC......R",
    "R.....CWWC.....R",
    "R.....CWWC.....R",
    "R.....TCTT.....R",
    "R......TT......R",
    "R......EE......R",
    "R......SS......R",
    "R......SD......R",
    "R......SS......R",
    "R......SD......R",
    "R......SS......R",
    "R...MM.SD......R",
    "R...MM.........R",
    "RRRRRRRRRRRRRRRR",
]

PALETTE: Dict[str, RGBA] = {
    ".": (22, 20, 28, 255),      # Deep cave slate background
    "B": (214, 138, 36, 255),    # BP amber-gold border
    "R": (46, 178, 212, 255),    # RP soul-cyan border
    "W": (255, 252, 224, 255),   # White-hot flame core
    "Y": (255, 212, 72, 255),    # Standard torch yellow flame
    "O": (242, 125, 32, 255),    # Standard torch orange flame
    "C": (132, 245, 255, 255),   # Soul torch bright cyan flame
    "T": (38, 162, 204, 255),    # Soul torch deep turquoise flame
    "E": (255, 160, 48, 255),    # Ember collar
    "S": (148, 108, 62, 255),    # Oak stick highlight
    "D": (104, 74, 40, 255),     # Oak stick shadow
    "A": (255, 185, 64, 255),    # BP badge mark (bottom-right)
    "M": (96, 232, 255, 255),    # RP badge mark (bottom-left)
}


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def encode_256_icon(grid_16x16: list[str], scale: int = 16) -> bytes:
    """Renders a 16x16 palette grid into a valid 256x256 8-bit RGBA PNG."""
    width = 16 * scale
    height = 16 * scale

    raw_rows = bytearray()
    for row_str in grid_16x16:
        pixel_row = bytearray()
        for ch in row_str:
            r, g, b, a = PALETTE[ch]
            pixel_row.extend(bytes((r, g, b, a)) * scale)
        for _ in range(scale):
            raw_rows.append(0)  # Filter type 0 (None)
            raw_rows.extend(pixel_row)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), level=9)

    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )


def resolve_pack_root(script_dir: Path) -> Path:
    """Finds whether OffhandTorch_BP lives directly in script_dir or under Offhand_Torch_Addon/."""
    if (script_dir / "OffhandTorch_BP").is_dir():
        return script_dir
    nested = script_dir / "Offhand_Torch_Addon"
    if (nested / "OffhandTorch_BP").is_dir():
        return nested
    return script_dir


def generate_icons(pack_root: Path) -> None:
    bp_icon = pack_root / "OffhandTorch_BP" / "pack_icon.png"
    rp_icon = pack_root / "OffhandTorch_RP" / "pack_icon.png"

    bp_icon.parent.mkdir(parents=True, exist_ok=True)
    rp_icon.parent.mkdir(parents=True, exist_ok=True)

    bp_icon.write_bytes(encode_256_icon(BP_GRID))
    rp_icon.write_bytes(encode_256_icon(RP_GRID))
    print(f"[ICON] Generated {bp_icon} ({bp_icon.stat().st_size} B)")
    print(f"[ICON] Generated {rp_icon} ({rp_icon.stat().st_size} B)")


def package_mcpack(pack_dir: Path, output_path: Path) -> None:
    """
    Packages a single BP or RP folder into a standalone .mcpack archive.
    Bedrock .mcpack files require manifest.json directly at the archive root
    (without an outer wrapper directory) and no macOS .DS_Store metadata.
    """
    excluded_names = {".DS_Store", "Thumbs.db", "__pycache__"}
    with zipfile.ZipFile(output_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(pack_dir.rglob("*")):
            if file_path.is_dir() or file_path.name in excluded_names:
                continue
            arcname = file_path.relative_to(pack_dir).as_posix()
            zf.write(file_path, arcname)
    print(f"[PACK] Built {output_path} ({output_path.stat().st_size} B)")


def package_mcaddon(pack_root: Path, output_path: Path) -> None:
    """Packages both BP and RP folders together into a 1-click .mcaddon installer."""
    excluded_names = {".DS_Store", "Thumbs.db", "__pycache__"}
    with zipfile.ZipFile(output_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for pack_name in ("OffhandTorch_BP", "OffhandTorch_RP"):
            pack_dir = pack_root / pack_name
            for file_path in sorted(pack_dir.rglob("*")):
                if file_path.is_dir() or file_path.name in excluded_names:
                    continue
                arcname = file_path.relative_to(pack_root).as_posix()
                zf.write(file_path, arcname)
    print(f"[PACK] Built {output_path} ({output_path.stat().st_size} B)")


def main() -> int:
    script_dir = Path(__file__).resolve().parent
    pack_root = resolve_pack_root(script_dir)

    generate_icons(pack_root)

    # Run validator automatically if present
    for candidate in ("validate_addon.py", "add_on_file_tree_and_hash_validator.py"):
        validator_script = script_dir / candidate
        if validator_script.is_file():
            cmd = [sys.executable, str(validator_script)]
            tree_file = script_dir / "file_tree.txt"
            if tree_file.is_file():
                cmd.extend(["--tree", str(tree_file)])
            result = subprocess.run(cmd, check=False)
            if result.returncode != 0:
                print("[ERROR] Validation failed; aborting packaging.", file=sys.stderr)
                return result.returncode
            break

    # 1. Build standalone .mcpack files (manifest.json at archive root)
    package_mcpack(
        pack_root / "OffhandTorch_BP",
        script_dir / "OffhandTorch_BP_v2.1.mcpack",
    )
    package_mcpack(
        pack_root / "OffhandTorch_RP",
        script_dir / "OffhandTorch_RP_v2.1.mcpack",
    )

    # 2. Build combined .mcaddon file (imports both BP + RP in one click)
    output_mcaddon = script_dir / "Offhand_Torch_v2.1.mcaddon"
    package_mcaddon(pack_root, output_mcaddon)
    return 0


if __name__ == "__main__":
    sys.exit(main())