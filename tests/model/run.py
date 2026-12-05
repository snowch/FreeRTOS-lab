#!/usr/bin/env python3
"""Compile named and unseen C model edits natively against independent oracle."""
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
CHAPTER = ROOT / "content/chapters/02"
HEADER = ROOT / "runtime/rv32/model"
ORACLE = Path(__file__).resolve().with_name("reference.c")

# Cases include named edit/exercise and separate unseen parameters.
CASES = [
    ("polling", 5, 1, 1), ("polling", 7, 1, 1), ("polling", 3, 1, 1),
    ("polling", 6, 2, 1), ("polling", 3, 8, 1),
    ("state-machine", 5, 1, 1), ("state-machine", 7, 1, 1), ("state-machine", 5, 2, 1),
    ("state-machine", 7, 2, 1), ("state-machine", 6, 3, 1),
    ("cooperative", 5, 1, 1), ("cooperative", 5, 1, 4), ("cooperative", 5, 1, 2),
    ("cooperative", 6, 3, 2), ("cooperative", 5, 5, 3),
]


def define(source, name, value):
    source, count = re.subn(rf"^#define {name} [0-9]+$", f"#define {name} {value}", source, flags=re.M)
    assert count == 1, f"Expected one precise edit: {name}"
    return source


def run(command):
    subprocess.run([str(item) for item in command], check=True, timeout=15)


with tempfile.TemporaryDirectory(prefix="freertos-model-") as directory:
    temp = Path(directory)
    for policy, work, button, chunk in CASES:
        source = (CHAPTER / (policy + ".c")).read_text(encoding="utf-8")
        source = define(source, "SENSOR_WORK_STEPS" if policy == "cooperative" else "SENSOR_WAIT_STEPS", work)
        source = define(source, "BUTTON_AT", button)
        if policy == "cooperative":
            source = define(source, "SENSOR_CHUNK_STEPS", chunk)
        (temp / "model.c").write_text(source, encoding="utf-8")
        run(["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", "-Dmain=model_main",
             "-I", HEADER, "-c", temp / "model.c", "-o", temp / "model.o"])
        run(["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2",
             ORACLE, temp / "model.o", "-o", temp / "check"])
        run([temp / "check", policy, work, button, chunk, 10])
