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

# Standalone ready-list C model: independent ranking by priority and circular
# distance from the last selection in that bucket, not a kernel or tick claim.
with tempfile.TemporaryDirectory(prefix="freertos-ready-model-") as directory:
    temp = Path(directory)
    ready_source = (ROOT / "content/chapters/06/ready-list-model.c").read_text(encoding="utf-8")
    for priorities in [(2, 2, 3), (2, 2, 1), (2, 3, 3), (3, 1, 2), (1, 1, 1), (1, 3, 2)]:
        source = ready_source
        for label, priority in zip("ABH", priorities):
            source = define(source, label + "_PRIORITY", priority)
        (temp / "model.c").write_text(source, encoding="utf-8")
        run(["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", "-Dmain=model_main",
             "-I", HEADER, "-c", temp / "model.c", "-o", temp / "model.o"])
        run(["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2",
             ORACLE.with_name("ready-reference.c"), temp / "model.o", "-o", temp / "check"])
        result = subprocess.run([str(temp / "check"), *map(str, priorities)], text=True,
                                check=True, timeout=15, capture_output=True)
        names = ("Idle", "A", "B", "H")
        expected = ("Concept model (logical decisions, not kernel ticks)\n"
                    f"Priorities: A {priorities[0]}, B {priorities[1]}, H {priorities[2]}\n")
        last = {p: 3 for p in range(1, 4)}
        for d, mask in enumerate((3, 3, 7, 2, 3, 0)):
            eligible = [tag for tag in (1, 2, 3) if mask & (1 << (tag-1))]
            expected += f"Decision {d} ready buckets:"
            for p in (3, 2, 1):
                bucket = [names[tag] for tag in eligible if priorities[tag-1] == p]
                expected += f" p{p}: " + (" ".join(bucket) if bucket else "empty")
            expected += "\n"
            if eligible:
                winner = min(eligible, key=lambda t: (-priorities[t-1], (t-last[priorities[t-1]]-1) % 3))
                p = priorities[winner-1]
                last[p] = winner
                expected += f"Decision {d} selected: {names[winner]} p{p}; next scan starts {names[winner % 3+1]}\n"
            else:
                expected += f"Decision {d} selected: Idle p0; no worker ready\n"
        expected += f"PASS: native independent ready-list model A={priorities[0]} B={priorities[1]} H={priorities[2]}\n"
        assert result.stdout == expected, repr(result.stdout)
        print(result.stdout, end="")

# Deterministic split-read/store schedules: independent host C event oracle,
# and Python checks of learner-visible output. No host thread race or kernel.
with tempfile.TemporaryDirectory(prefix="freertos-interleaving-model-") as directory:
    temp = Path(directory)
    model = (ROOT / "content/chapters/08/lost-update-interleaving.c").read_text(encoding="utf-8")
    for start, mode in [(0, 0), (0, 1), (0, 2), (0, 3), (7, 0), (7, 1), (7, 2), (19, 2), (31, 3)]:
        source = define(define(model, "START_COUNT", start), "UPDATE_MODE", mode)
        (temp / "model.c").write_text(source, encoding="utf-8")
        run(["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", "-Dmain=model_main",
             "-I", HEADER, "-c", temp / "model.c", "-o", temp / "model.o"])
        run(["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2",
             ORACLE.with_name("interleaving-reference.c"), temp / "model.o", "-o", temp / "check"])
        result = subprocess.run([str(temp / "check"), str(start), str(mode)], text=True,
                                check=True, timeout=15, capture_output=True)
        final = start + (1 if mode == 0 else 2)
        schedules = [
            [(11, start, start), (21, start, start), (12, start+1, start), (22, start+1, start)],
            [(13, start+1, start+1), (23, start+2, start+2)],
            [(14, start, 1), (24, start, 1), (5, start+2, 2)],
            [(11, start, start), (12, start+1, start), (21, start+1, start+1), (22, start+2, start+1)],
        ]
        names = ("Aggregator", "A", "B")
        operations = (None, "read", "store", "indivisible model increment", "private increment", "aggregate")
        expected = ("Concept model (logical operations, not kernel ticks)\n"
                    f"Initial count: {start}; mode {mode}\n")
        for i, (operation, shared, local) in enumerate(schedules[mode], 1):
            expected += f"Step {i}: {names[operation//10]} {operations[operation%10]}; local {local}; shared {shared}\n"
        expected += (f"Intended increments: 2; observed increase: {final-start}\n"
                     f"Final count: {final}\n"
                     f"PASS: native independent interleaving model start={start} mode={mode} final={final}\n")
        assert result.stdout == expected, repr(result.stdout)
        print(result.stdout, end="")
