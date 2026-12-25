#!/usr/bin/env python3
"""
Add-On File Tree & Distinct Hash Validator

Validates that:
1. Every file declared in `file_tree.txt` (or the embedded fallback tree) exists
   on disk as a regular file relative to the location of this script / tree file.
2. Every file has a completely distinct SHA-256 content hash (catching accidental
   copy-paste duplicates or multiple empty placeholder files).

Exit Codes:
    0 - All expected files exist and all hashes are unique.
    1 - Validation failed (missing files, non-file entries, or duplicate hashes).
    2 - Configuration or file-tree parsing error.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import sys
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

# Embedded copy of file_tree.txt used automatically if file_tree.txt is not on disk
EMBEDDED_FILE_TREE = """\
Offhand_Torch_Addon/
├── OffhandTorch_BP/
│   ├── manifest.json
│   ├── items/
│   │   ├── offhand_torch.json
│   │   ├── offhand_soul_torch.json
│   │   └── offhand_redstone_torch.json
│   ├── recipes/
│   │   ├── to_offhand_torch.json
│   │   ├── to_vanilla_torch.json
│   │   ├── to_offhand_soul_torch.json
│   │   ├── to_vanilla_soul_torch.json
│   │   ├── to_offhand_redstone_torch.json
│   │   └── to_vanilla_redstone_torch.json
│   └── scripts/
│       └── main.js
└── OffhandTorch_RP/
    ├── manifest.json
    ├── animations/
    │   └── offhand_torch.animation.json
    ├── attachables/
    │   ├── offhand_torch.attachable.json
    │   ├── offhand_soul_torch.attachable.json
    │   └── offhand_redstone_torch.attachable.json
    ├── models/
    │   └── entity/
    │       └── offhand_torch.geo.json
    ├── textures/
    │   └── item_texture.json
    └── texts/
        └── en_US.lang
"""

# Regex matching standard ASCII/Unicode `tree` branch connectors (e.g., "├── ", "└── ", "|-- ")
CONNECTOR_PATTERN = re.compile(r"(├── |└── |\+-- |\|-- )")


@dataclass(frozen=True)
class TreeEntry:
    """Represents a parsed node from the visual directory tree."""

    depth: int
    name: str
    explicit_dir: bool


@dataclass(frozen=True)
class FileValidationResult:
    """Holds existence and hash metadata for a single expected file."""

    relative_path: Path
    full_path: Path
    exists: bool
    is_regular_file: bool
    size_bytes: int = 0
    sha256: Optional[str] = None
    error: Optional[str] = None


def parse_tree_lines(tree_text: str) -> List[Path]:
    """
    Parses a `tree`-formatted string into a list of relative file Paths.

    Directories are identified either by a trailing slash (`/` or `\\`) or by
    having child entries indented beneath them on the immediately following line.
    """
    raw_entries: List[TreeEntry] = []

    for line_number, raw_line in enumerate(tree_text.splitlines(), start=1):
        stripped_Check = raw_line.strip()
        if not stripped_Check:
            continue

        match = CONNECTOR_PATTERN.search(raw_line)
        if match:
            # Each indentation column block in standard `tree` output is 4 characters wide
            prefix_len = match.start()
            if prefix_len % 4 != 0:
                raise ValueError(
                    f"Malformed tree indentation on line {line_number}: {raw_line!r}"
                )
            depth = (prefix_len // 4) + 1
            entry_text = raw_line[match.end() :].strip()
        else:
            # Root node line without a branch connector
            leading_spaces = len(raw_line) - len(raw_line.lstrip(" "))
            depth = leading_spaces // 4
            entry_text = stripped_Check

        if not entry_text:
            raise ValueError(f"Empty path entry on line {line_number}.")

        explicit_dir = entry_text.endswith("/") or entry_text.endswith("\\")
        clean_name = entry_text.rstrip("/\\").strip()
        if not clean_name:
            raise ValueError(f"Invalid directory name on line {line_number}: {raw_line!r}")

        raw_entries.append(
            TreeEntry(depth=depth, name=clean_name, explicit_dir=explicit_dir)
        )

    if not raw_entries:
        raise ValueError("The provided file tree contains no entries.")

    expected_files: List[Path] = []
    ancestor_stack: List[str] = []

    for index, entry in enumerate(raw_entries):
        # Verify hierarchy depth never jumps forward by more than 1 level at a time
        if entry.depth > len(ancestor_stack):
            raise ValueError(
                f"Unexpected indentation jump at entry {entry.name!r} (depth {entry.depth})."
            )

        # Trim stack to the current node's parent depth
        ancestor_stack = ancestor_stack[: entry.depth]
        ancestor_stack.append(entry.name)

        # Check whether the next entry is nested deeper under this entry
        has_children = (
            index + 1 < len(raw_entries) and raw_entries[index + 1].depth > entry.depth
        )
        is_directory = entry.explicit_dir or has_children

        if not is_directory:
            expected_files.append(Path(*ancestor_stack))

    return expected_files


def compute_sha256(file_path: Path, chunk_size: int = 65536) -> str:
    """Computes the hex-encoded SHA-256 digest of a file in streaming chunks."""
    hasher = hashlib.sha256()
    with file_path.open("rb") as handle:
        while True:
            chunk = handle.read(chunk_size)
            if not chunk:
                break
            hasher.update(chunk)
    return hasher.hexdigest()


def load_tree_specification(script_dir: Path, custom_tree_file: Optional[Path]) -> Tuple[str, str]:
    """
    Loads the tree text either from an explicit `--tree` path, a sibling
    `file_tree.txt` next to this script, or the embedded fallback specification.
    """
    if custom_tree_file is not None:
        resolved = custom_tree_file.resolve()
        return resolved.read_text(encoding="utf-8"), str(resolved)

    default_tree_path = script_dir / "file_tree.txt"
    if default_tree_path.is_file():
        return default_tree_path.read_text(encoding="utf-8"), str(default_tree_path)

    return EMBEDDED_FILE_TREE, "embedded file_tree.txt specification"


def validate_files(base_dir: Path, expected_rel_paths: List[Path]) -> List[FileValidationResult]:
    """Checks existence, file type, byte size, and SHA-256 hash for every expected path."""
    results: List[FileValidationResult] = []

    for rel_path in expected_rel_paths:
        full_path = base_dir / rel_path

        try:
            if not full_path.exists():
                results.append(
                    FileValidationResult(
                        relative_path=rel_path,
                        full_path=full_path,
                        exists=False,
                        is_regular_file=False,
                    )
                )
                continue

            if not full_path.is_file():
                results.append(
                    FileValidationResult(
                        relative_path=rel_path,
                        full_path=full_path,
                        exists=True,
                        is_regular_file=False,
                        error="Path exists on disk, but it is a directory or special node rather than a regular file.",
                    )
                )
                continue

            file_size = full_path.stat().st_size
            digest = compute_sha256(full_path)

            results.append(
                FileValidationResult(
                    relative_path=rel_path,
                    full_path=full_path,
                    exists=True,
                    is_regular_file=True,
                    size_bytes=file_size,
                    sha256=digest,
                )
            )
        except OSError as exc:
            results.append(
                FileValidationResult(
                    relative_path=rel_path,
                    full_path=full_path,
                    exists=full_path.exists(),
                    is_regular_file=False,
                    error=f"OS/IO error while reading file: {exc}",
                )
            )

    return results


def build_arg_parser() -> argparse.ArgumentParser:
    """Configures command-line arguments for optional path overrides."""
    parser = argparse.ArgumentParser(
        description="Validate that every file in file_tree.txt exists and has a unique SHA-256 hash."
    )
    parser.add_argument(
        "--base-dir",
        type=Path,
        default=None,
        help="Base directory to resolve tree paths against (defaults to the directory containing this script / tree file).",
    )
    parser.add_argument(
        "--tree",
        type=Path,
        default=None,
        help="Optional path to an external file_tree.txt file.",
    )
    return parser


def main() -> int:
    """Entry point executing tree loading, disk checks, hash collision checks, and reporting."""
    parser = build_arg_parser()
    args = parser.parse_args()

    # Determine the directory where this script resides
    script_dir = Path(__file__).resolve().parent

    try:
        tree_text, tree_source = load_tree_specification(script_dir, args.tree)
        expected_files = parse_tree_lines(tree_text)
    except (OSError, ValueError) as exc:
        print(f"[ERROR] Failed to load or parse file tree: {exc}", file=sys.stderr)
        return 2

    # Resolve base directory relative to --base-dir, --tree's parent, or this script's parent
    if args.base_dir is not None:
        base_dir = args.base_dir.resolve()
    elif args.tree is not None:
        base_dir = args.tree.resolve().parent
    else:
        base_dir = script_dir

    print("=" * 76)
    print("Add-On File Tree & Hash Distinctness Validator")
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

    # Identify any SHA-256 hash shared by two or more files
    duplicate_groups: Dict[str, List[FileValidationResult]] = {
        digest: group for digest, group in hash_buckets.items() if len(group) > 1
    }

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

    if invalid_results:
        has_failures = True
        print(f"[FAIL] {len(invalid_results)} path(s) could not be validated as regular files:")
        for inv in invalid_results:
            print(f"  - {inv.relative_path.as_posix()}: {inv.error}")

    if duplicate_groups:
        has_failures = True
        print(
            f"[FAIL] Hash collision detected! {len(duplicate_groups)} SHA-256 hash(es) are shared across multiple files:"
        )
        for digest, group in duplicate_groups.items():
            print(f"  SHA-256 {digest}:")
            for dup in group:
                print(f"    * {dup.relative_path.as_posix()} ({dup.size_bytes} bytes)")

    if has_failures:
        print("=" * 76)
        print("RESULT: FAILED")
        print("=" * 76)
        return 1

    print(
        f"[PASS] All {len(expected_files)} files exist on disk and have {len(hash_buckets)} distinct SHA-256 hashes."
    )
    print("=" * 76)
    print("RESULT: PASSED")
    print("=" * 76)
    return 0


if __name__ == "__main__":
    sys.exit(main())