#!/usr/bin/env python3
"""Qualify actual browser-downloaded board ELF/UF2 pairs independently.

This script takes the exact generated evidence from tests/browser/pico2-firmware.mjs.
Optionally compare separate native SDK builds of the same source. Native and
browser binaries need not be identical: each UF2 must independently match
picotool's conversion of its own ELF. Nothing here flashes hardware.
"""
import argparse
import json
from pathlib import Path
import re
import sys

from verify_rv32 import command, digest, inspect_elf, inspect_uf2, require, verify

ROOT = Path(__file__).resolve().parents[2]
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "tools"))
from board_profiles import TOKENS, board_profile, verify_rv32_profile


def canonical_matrix():
    content = ROOT / "content/chapters"
    matrix = json.loads((Path(__file__).parent / "lesson-matrix.json").read_text())
    expected = {}
    for path in sorted(content.glob("*/manifest.json")):
        for lesson in json.loads(path.read_text())["lessons"]:
            expected[lesson["id"]] = (path.parent.name + "/" + lesson["source"],
                board_profile(lesson["scenario"], lesson["mode"], lesson.get("profiles",[lesson["mode"]])))
    listed = {lesson["id"]: (lesson["source"], lesson["profile"]) for lesson in matrix}
    require(len(listed) == len(matrix) and listed == expected, "canonical firmware matrix incomplete")
    for lesson in matrix:
        starter = (content / lesson["source"]).read_bytes()
        edited = starter.decode("utf-8")
        for name, before, after in lesson["edits"]:
            edited, count = re.subn(rf"^#define {re.escape(name)} {re.escape(before)}$",
                                    f"#define {name} {after}", edited, flags=re.M)
            require(count == 1 and before != after, "named edit does not match exact source")
        yield lesson, (starter, edited.encode("utf-8"))


def verify_matrix(args):
    evidence = args.evidence
    manifest_bytes = (evidence / "manifest.json").read_bytes()
    manifest_hash = digest(manifest_bytes)
    require((evidence / "manifest-hash.txt").read_text().strip() == manifest_hash,
            "manifest receipt differs from actual fetched publication")
    manifest = json.loads(manifest_bytes)
    board = manifest["pico2"]
    require(board["target"] == "rp2350-riscv", "unexpected board firmware target")
    require(board["consoleStartPolicy"] == "wait-for-usb-cdc-dtr" and all(
            board["profiles"][profile]["consoleStartPolicy"] == board["consoleStartPolicy"]
            for profile in TOKENS), "board console start policy mismatch")
    common = json.loads((ROOT / "firmware/pico2/pins.json").read_text())
    rv32 = json.loads((ROOT / "firmware/pico2/browser-rv32/pins.json").read_text())
    pins = {"sdkRevision": common["sdk"]["commit"], "tinyusbRevision": common["tinyusb"]["commit"],
            "kernelRevision": common["kernel"]["commit"], "communityPortRevision": common["community"]["commit"],
            "port": rv32["port"], "compiler": rv32["compiler"], "portPatch": rv32["portPatch"]}
    require(board["pins"] == pins, "board manifest pins do not match pinned source/compiler inputs")
    require(set(board["profiles"]) == set(TOKENS), "board profile inventory mismatch")
    for token in TOKENS:
        config = (ROOT / ("runtime/rv32/model/lab_model.h" if token == "model" else
                          "firmware/pico2/browser-rv32/memory/FreeRTOSConfig.h" if token == "actual-memory" else
                          "firmware/pico2/browser-rv32/FreeRTOSConfig.h"))
        verify_rv32_profile(board["profiles"][token], token, config.read_text(), pins["portPatch"]["patchedSha256"])
    matrix = list(canonical_matrix())
    expected = {"ch" + str(int(lesson["source"].split("/")[0])) + "-" + lesson["id"]:
                "concept-model" if lesson["profile"] == "model" else "freertos-browser"
                for lesson, _ in matrix}
    expected_profiles = {"ch" + str(int(lesson["source"].split("/")[0])) + "-" + lesson["id"]:
                         lesson["profile"] for lesson, _ in matrix}
    require(board["scenarioProfiles"] == expected_profiles, "board scenario/profile binding mismatch")
    require(board["scenarios"] == expected, "manifest board scenario set differs from canonical matrix")
    require({path.name for path in evidence.iterdir() if path.is_dir()} ==
            {lesson["id"] for lesson, _ in matrix}, "extra or missing browser evidence lesson")
    report = {"manifest_sha256": manifest_hash, "target": "rp2350-riscv", "pins": pins, "lessons": {},
              "physical_execution_verified": False, "physical_measurements": []}
    for lesson, sources in matrix:
        profile = lesson["profile"]
        scenario = "ch" + str(int(lesson["source"].split("/")[0])) + "-" + lesson["id"]
        mode = expected[scenario]
        config_hash = board["profiles"][profile]["configSha256"]
        require(re.fullmatch(r"[0-9a-f]{64}", config_hash), "invalid board config digest")
        lesson_report = report["lessons"][lesson["id"]] = {}
        parent = evidence / lesson["id"]
        require({path.name for path in parent.iterdir() if path.is_dir()} == {"baseline", "edited"},
                "missing or extra browser evidence variant")
        for variant, source in zip(("baseline", "edited"), sources):
            directory = parent / variant
            app = directory / "lesson.c"
            require(app.read_bytes() == source, "browser evidence is not exact canonical draft")
            receipt = json.loads((directory / "receipt.json").read_text())
            source_hash = digest(source)
            identity = {"protocol": 1, "target": "rp2350-riscv", "scenario": scenario,
                        "mode": mode, "profile": profile, "sourceHash": source_hash,
                        "manifestHash": manifest_hash, "configHash": config_hash}
            require(receipt["identity"] == identity, "board build identity mismatch")
            expected_build_hash = digest(json.dumps(identity, separators=(",", ":"),
                                                   ensure_ascii=False).encode("utf-8"))
            require(receipt["buildHash"] == expected_build_hash and
                    receipt["sourceHash"] == source_hash and receipt["configHash"] == config_hash and
                    receipt["manifestHash"] == manifest_hash, "board build hash or provenance mismatch")
            require(receipt["kernelLinked"] is (profile != "model") and
                    receipt["physicalExecutionVerified"] is False, "invalid build-only profile metadata")
            require(receipt["consoleStartPolicy"] == board["consoleStartPolicy"] and
                    receipt["observedIdentityFields"]["Console startup"] == "Connect USB serial (DTR) to begin",
                    "browser receipt console start policy mismatch")
            require(receipt["portAssemblySha256"] == board["profiles"][profile]["portAssemblySha256"],
                    "browser matrix receipt port assembly pin mismatch")
            require(receipt["target"] == "rp2350-riscv" and receipt["profile"] == profile,
                    "board receipt target/profile mismatch")
            verified, metadata, abi = verify(directory / "firmware.elf", directory / "firmware.uf2",
                profile, args.prefix, args.picotool, app, receipt["sourceHash"])
            require(verified["elf_sha256"] == receipt["elfSha256"] and
                    verified["uf2_sha256"] == receipt["uf2Sha256"], "download receipt hash mismatch")
            (directory / "independent-picotool-info.txt").write_text(metadata)
            (directory / "independent-readelf.txt").write_text(abi)
            variant_report = lesson_report[variant] = {"browser": verified}
            if lesson["id"] == "first-run":
                # Confirm the actual learner function's machine instruction
                # carries the edit, rather than relying on image hashes alone.
                disassembly = command(args.prefix + "objdump", "-d", "--disassemble=sensor_task",
                                      directory / "firmware.elf")
                literal = re.search(rb"^#define READING_BASE ([0-9]+)$", source, re.M)
                require(literal and re.search(r"\baddi\s+[a-z0-9]+,[a-z0-9]+," + literal.group(1).decode() +
                                              r"(?:\s|$)", disassembly), "learner reading edit absent from actual machine instruction")
                for symbol in ("xTaskGetTickCount", "vTaskDelay", "__wrap_printf", "lab_event"):
                    require("<" + symbol + ">" in disassembly, "learner function lacks actual call " + symbol)
                (directory / "independent-sensor-disassembly.txt").write_text(disassembly)
            if args.native:
                native = args.native / lesson["id"] / variant
                native_app = native / "lesson.c"
                require(native_app.read_bytes() == source, "independent native C differs from browser draft")
                native_verified, _, _ = verify(native / "pico2_lesson.elf", native / "pico2_lesson.uf2",
                    profile, args.prefix, args.picotool, native_app, source_hash)
                native_receipt = json.loads((native / "manifest.json").read_text())
                require(native_receipt["sourceSha256"] == source_hash and
                        native_receipt["profile"] == profile and native_receipt["target"] == "rp2350-riscv" and
                        native_receipt["configSha256"] == config_hash,
                        "native profile/source metadata mismatch")
                require(native_receipt["physical_execution_verified"] is False and
                        native_receipt["sdkRevision"] == pins["sdkRevision"] and
                        native_receipt["tinyusbRevision"] == pins["tinyusbRevision"] and
                        native_receipt["compiler"] == pins["compiler"] and
                        native_receipt["kernelRevision"] == (pins["kernelRevision"] if profile != "model" else None) and
                        native_receipt["communityPortRevision"] == (pins["communityPortRevision"] if profile != "model" else None),
                        "native candidate pin/mode metadata mismatch")
                require(native_receipt["consoleStartPolicy"] == board["consoleStartPolicy"],
                        "native receipt console start policy mismatch")
                require(native_receipt["portAssemblySha256"] == board["profiles"][profile]["portAssemblySha256"],
                        "native receipt port assembly pin mismatch")
                native_profile = json.loads((native / "profile.json").read_text())
                require(native_profile == board["profiles"][profile], "native fixed board configuration differs from browser")
                # Verify the independent native candidate checksums, not just
                # the three artifact digests compared above.
                expected_files = {"lesson.c", "pico2_lesson.elf", "pico2_lesson.uf2", "profile.json", "manifest.json",
                                  "readelf.txt", "nm.txt", "picotool.txt"}
                checked = set()
                for line in (native / "SHA256SUMS").read_text().splitlines():
                    checksum, name = line.split("  ", 1)
                    require(name in expected_files and name not in checked, "unexpected native checksum path")
                    require(digest((native / name).read_bytes()) == checksum, "native candidate checksum mismatch")
                    checked.add(name)
                require(checked == expected_files, "missing native candidate checksum")
                variant_report["native"] = native_verified
            print(f"PASS: {lesson['id']} {variant} ({profile}), {verified['matched_elf_bytes']} ELF bytes and exact picotool UF2")
        for key in ("browser", "native") if args.native else ("browser",):
            before = lesson_report["baseline"][key]
            after = lesson_report["edited"][key]
            require(before["elf_sha256"] != after["elf_sha256"] and
                    before["uf2_sha256"] != after["uf2_sha256"],
                    f"{key} named source edit did not change actual firmware")
        # Even correct, independently packaged firmware for a DIFFERENT edit
        # is invalid evidence for the baseline ELF. No fabricated success.
        _, backed, _, _ = inspect_elf((parent / "baseline/firmware.elf").read_bytes())
        try:
            inspect_uf2((parent / "edited/firmware.uf2").read_bytes(), backed)
        except ValueError:
            pass
        else:
            raise RuntimeError("accepted edited UF2 as baseline ELF payload")
    (evidence / "verification.json").write_text(json.dumps(report, indent=2) + "\n")
    print(f"PASS: all {2 * len(matrix)} browser starter/edit ELF + UF2 pairs verified independently; no hardware test.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--prefix", required=True)
    parser.add_argument("--picotool", required=True)
    parser.add_argument("--native", type=Path, help="separate native SDK build matrix")
    verify_matrix(parser.parse_args())


if __name__ == "__main__":
    main()
