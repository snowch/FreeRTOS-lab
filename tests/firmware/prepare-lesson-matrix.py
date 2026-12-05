#!/usr/bin/env python3
"""Copy canonical source exactly and create deterministic named lesson edits."""
import json
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
from board_profiles import board_profile

root, out = map(Path, sys.argv[1:])
matrix = json.loads((Path(__file__).parent / "lesson-matrix.json").read_text())
# A new public lesson must get both a baseline and named edit in firmware CI.
expected = {}
for manifest in sorted(root.glob("*/manifest.json")):
    for lesson in json.loads(manifest.read_text())["lessons"]:
        expected[lesson["id"]] = (f"{manifest.parent.name}/{lesson['source']}",
                                  board_profile(lesson["scenario"], lesson["mode"], lesson.get("profiles", [lesson["mode"]])))
listed = {item["id"]: (item["source"], item["profile"]) for item in matrix}
if listed != expected or len(listed) != len(matrix):
    raise RuntimeError(f"Firmware matrix mismatch: expected {expected}, listed {listed}")
for item in matrix:
    canonical = root / item["source"]
    baseline = canonical.read_bytes()
    edited = baseline.decode("utf-8")
    for name, before, after in item["edits"]:
        pattern = rf"^#define {re.escape(name)} {re.escape(before)}$"
        edited, count = re.subn(pattern, f"#define {name} {after}", edited, flags=re.M)
        if count != 1 or before == after:
            raise RuntimeError(f"edit no longer corresponds to canonical source: {item}")
    for variant, source in (("baseline", baseline), ("edited", edited.encode("utf-8"))):
        path = out / item["id"] / variant / "lesson.c"
        path.parent.mkdir(parents=True)
        path.write_bytes(source)
    print(item["id"], item["profile"])
