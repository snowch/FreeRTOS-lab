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
        result = subprocess.run([str(temp / "check"), policy, str(work), str(button), str(chunk), "10"],
                                check=True, timeout=15, text=True, capture_output=True)
        # Compare the printed learner-facing values to independently computed
        # logical slots, not merely to an event emitted by the same program.
        observed, complete = button, work
        if policy == "polling":
            observed = max(work, button)
        elif policy == "cooperative" and button < work:
            observed = min(work, ((button + chunk - 1) // chunk) * chunk)
            complete += int(observed < work)
        expected = (
            "Concept model (logical slots, not kernel ticks)\n"
            f"Conversion completed at slot {complete}\n"
            f"Button pending at slot {button}, observed at slot {observed}\n"
            f"Button observation delay: {observed - button} slots\n"
            f"PASS: model {policy} work={work} input={button} chunk={chunk} observed={observed} "
            f"delay={observed - button} complete={complete} horizon=10\n"
        )
        assert result.stdout == expected, repr(result.stdout)
        print(result.stdout, end="")

# Independently verify monotonic slots against the actual authored modular
# arithmetic C model, including wrap and non-wrap cases. No kernel linked.
with tempfile.TemporaryDirectory(prefix="freertos-wrap-model-") as directory:
    temp = Path(directory)
    wrap_source = (ROOT / "content/chapters/05/wrap-safe-elapsed.c").read_text(encoding="utf-8")
    for start, wait in [(250, 8), (250, 4), (254, 8), (253, 4), (8, 3), (255, 12)]:
        source = define(define(wrap_source, "START_COUNTER", start), "WAIT_STEPS", wait)
        (temp / "model.c").write_text(source, encoding="utf-8")
        run(["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", "-Dmain=model_main",
             "-I", HEADER, "-c", temp / "model.c", "-o", temp / "model.o"])
        run(["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2",
             ORACLE.with_name("wrap-reference.c"), temp / "model.o", "-o", temp / "check"])
        result = subprocess.run([str(temp / "check"), str(start), str(wait)], text=True,
                                check=True, timeout=15, capture_output=True)
        target = (start + wait) % 256
        naive_first = next(slot for slot in range(13) if (start + slot) % 256 >= target)
        expected = ("Concept model (logical slots, not kernel ticks)\n"
                    f"Start counter: {start}; wait: {wait} slots; target: {target}\n")
        expected += "".join(f"Slot {slot}: counter {(start + slot) % 256}, modular elapsed {slot}, "
                            f"naive {int((start + slot) % 256 >= target)}, safe {int(slot >= wait)}\n"
                            for slot in range(13))
        expected += f"First naive true: slot {naive_first}; first safe true: slot {wait}\n"
        expected += (f"PASS: native wrap reference start={start} wait={wait} target={target} "
                     f"naive={naive_first} safe={wait}\n")
        assert result.stdout == expected, repr(result.stdout)
        print(result.stdout, end="")
