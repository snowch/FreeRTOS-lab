#!/usr/bin/env python3
"""Native learner C versus independent host-C timing oracle, no kernel."""
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "content/chapters/16"
HEADER = ROOT / "runtime/rv32/model"
REFERENCE = ROOT / "tests/runtime-probes/ch16/model-reference.c"

CAPTURE = r'''
#include <stdio.h>
#include <stdlib.h>
#include "lab_model.h"
void lab_event(unsigned k, unsigned i, unsigned a, unsigned b) {
    fprintf(stderr, "%u %u %u %u\n", k, i, a, b);
}
void lab_assert(unsigned line) { fprintf(stderr, "assertion at %u\n", line); exit(99); }
'''

UTIL = [
    (), ("LOW_DEMAND", 3), ("LOW_DEMAND", 3, "LOW_DEADLINE", 5),
    ("HIGH_PERIOD", 6), ("HIGH_DEMAND", 3, "LOW_DEMAND", 5),
    ("HORIZON", 7), ("HORIZON", 6), ("HORIZON", 1),
    ("HIGH_PERIOD", 2, "HIGH_DEMAND", 2, "HIGH_DEADLINE", 2, "HORIZON", 12),
    ("HIGH_PERIOD", 6, "LOW_PERIOD", 10, "LOW_DEMAND", 7, "LOW_DEADLINE", 10, "HORIZON", 60),
    ("LOW_PERIOD", 10, "LOW_DEMAND", 6, "LOW_DEADLINE", 10),
    ("HIGH_DEMAND", 4, "HIGH_DEADLINE", 3, "HORIZON", 17),
    ("HIGH_PERIOD", 0), ("HIGH_DEMAND", 0), ("LOW_DEADLINE", 0),
    ("HORIZON", 61), ("LOW_DEMAND", 8),
]
JITTER = [
    (), ("HIGH_JITTER", 0), ("LOW_BLOCKING", 0), ("LOW_JITTER", 0),
    ("HIGH_JITTER", 2), ("LOW_BLOCKING", 5, "LOW_DEADLINE", 4),
    ("HIGH_DEMAND", 4, "HIGH_DEADLINE", 4),
    ("HIGH_PERIOD", 3, "HIGH_DEMAND", 2, "HIGH_JITTER", 2, "HIGH_DEADLINE", 3,
     "LOW_DEMAND", 1, "LOW_BLOCKING", 0, "LOW_JITTER", 0),
    ("HIGH_PERIOD", 0), ("HIGH_JITTER", 5), ("LOW_JITTER", -1),
    ("LOW_BLOCKING", -1), ("LOW_DEADLINE", 9),
]


def compile_c(command):
    subprocess.run([str(x) for x in command], check=True, timeout=15)


def invoke(command):
    return subprocess.run([str(x) for x in command], capture_output=True, text=True, timeout=15)


def source_variant(source, edits):
    for name, value in zip(edits[::2], edits[1::2]):
        source, count = re.subn(rf"^#define {name} -?\d+$", f"#define {name} {value}", source, flags=re.M)
        assert count == 1, name
    return source


def parameters(source, names):
    return [int(re.search(rf"^#define {name} (-?\d+)$", source, re.M)[1]) for name in names]


def utilization_records(text, args):
    hp, hc, hd, lp, lc, ld, horizon = args
    records = [(262, 1, hp, hc), (263, 1, hd, 0), (262, 2, lp, lc),
               (263, 2, ld, 0), (264, 0, horizon, 0)]
    decisions = {}
    for line in text.splitlines():
        kind, *values = line.split()
        fields = tuple(map(int, values))
        if kind == "U":
            records.append((265, 0, *fields))
        elif kind == "R":
            task, candidate, arrivals, following = fields
            records.extend([(266, task, candidate, arrivals), (267, task, following, 0)])
        elif kind == "R-final":
            task, candidate, passed = fields
            decisions[task] = passed
            records.append((268, *fields))
        elif kind == "J":
            job, task, release, due = fields
            records.extend([(269, job, task, release), (270, job, due, hc if task == 1 else lc)])
        elif kind in ("S", "C", "F"):
            records.append(({"S": 271, "C": 272, "F": 273}[kind], *fields))
        elif kind == "SUM":
            jobs, completed, late, overdue, censored, idle = fields
            records.extend([(274, 0, jobs, idle), (275, 0, overdue, censored),
                            (276, 0, decisions[1], decisions[2]), (100, completed, late, horizon)])
        else:
            raise AssertionError(line)
    return records


def jitter_records(text, args):
    hp, hc, hd, hj, lp, lc, ld, lj, blocking = args
    records = [(277, 1, hp, hc), (278, 1, hd, hj), (277, 2, lp, lc), (278, 2, ld, lj),
               (279, 2, blocking, 0)]
    decisions = {}
    for line in text.splitlines():
        kind, *values = line.split()
        fields = tuple(map(int, values))
        if kind == "R":
            task, candidate, arrivals, following = fields
            records.extend([(280, task, candidate, arrivals), (281, task, following, 0)])
        elif kind == "R-final":
            task, actual, nominal, due, passed = fields
            decisions[task] = passed
            # H has no higher priority task. The independent C oracle
            # reports its final result directly; the teaching model also
            # emits a single stable no-interference step only if it passes.
            if task == 1 and passed:
                records.extend([(280, 1, actual, 0), (281, 1, actual, 0)])
            records.extend([(282, task, actual, nominal), (283, task, due, passed)])
        else:
            raise AssertionError(line)
    records.extend([(284, 0, decisions[1], decisions[2]), (100, decisions[1], decisions[2], 0)])
    return records


def main():
    with tempfile.TemporaryDirectory(prefix="freertos-timing-model-") as directory:
        tmp = Path(directory)
        compile_c(["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", REFERENCE, "-o", tmp / "ref"])
        (tmp / "capture.c").write_text(CAPTURE)
        count = 0
        for mode, name, cases, expected in [
            ("utilization", "utilization-and-response-calculator", UTIL, utilization_records),
            ("jitter", "blocking-and-release-jitter-calculator", JITTER, jitter_records),
        ]:
            original = (SOURCE / (name + ".c")).read_text()
            names = ("HIGH_PERIOD", "HIGH_DEMAND", "HIGH_DEADLINE", "LOW_PERIOD", "LOW_DEMAND", "LOW_DEADLINE", "HORIZON") if mode == "utilization" else (
                "HIGH_PERIOD", "HIGH_DEMAND", "HIGH_DEADLINE", "HIGH_JITTER", "LOW_PERIOD", "LOW_DEMAND", "LOW_DEADLINE", "LOW_JITTER", "LOW_BLOCKING")
            for edits in cases:
                source = source_variant(original, edits)
                args = parameters(source, names)
                (tmp / "learner.c").write_text(source)
                compile_c(["gcc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2", "-I", HEADER,
                           tmp / "learner.c", tmp / "capture.c", "-o", tmp / "learner"])
                independent = invoke([tmp / "ref", mode, *args])
                learner = invoke([tmp / "learner"])
                if independent.returncode:
                    assert independent.returncode == learner.returncode == 1
                    assert independent.stdout == "INVALID bounded model inputs\n"
                    assert learner.stdout == "Invalid bounded model inputs\n"
                    assert learner.stderr == ""
                else:
                    assert learner.returncode == 0, learner.stderr
                    records = [tuple(map(int, x.split())) for x in learner.stderr.splitlines()]
                    assert records == expected(independent.stdout, args), (mode, args, records, independent.stdout)
                    assert learner.stdout.startswith("Concept model:")
                print(f"PASS: native exact authored {mode} model {args}, independent C event oracle, exit {learner.returncode}")
                count += 1
        print(f"PASS: {count} native authored timing-model variants")


if __name__ == "__main__":
    main()
