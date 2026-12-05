#!/usr/bin/env python3
"""Independently verify pristine/patched port inputs and published corresponding source."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PINS = ROOT / "firmware/pico2/browser-rv32/pins.json"
REL = "GCC/RP2350_RISC-V/portASM.S"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def run(*args, ok=True):
    result = subprocess.run([str(x) for x in args], capture_output=True, text=True)
    if ok:
        require(result.returncode == 0, result.stdout + result.stderr)
    else:
        require(result.returncode != 0, "known invalid materialization was accepted")
    return result.stdout + result.stderr


def files(root):
    return {str(path.relative_to(root)): digest(path.read_bytes())
            for path in root.rglob("*") if path.is_file()}


def verify(checkout, archive):
    checkout = checkout.resolve(strict=True)
    pins = json.loads(PINS.read_text())["portPatch"]
    revision = json.loads((ROOT / "firmware/pico2/pins.json").read_text())["community"]["commit"]
    require(run("git", "-C", checkout, "rev-parse", "HEAD").strip() == revision,
            "wrong pinned upstream checkout")
    original = (checkout / REL).read_bytes()
    require(digest(original) == pins["originalSha256"], "upstream assembly hash mismatch")
    patch = PINS.with_name(pins["file"]).read_bytes()
    require(digest(patch) == pins["sha256"], "patch hash mismatch")
    require(not run("git", "-C", checkout, "status", "--porcelain", "--ignored", "--untracked-files=all"),
            "original upstream checkout not pristine")
    helper = ROOT / "tools/prepare-pico2-rv32-port.py"
    with tempfile.TemporaryDirectory() as directory:
        temp = Path(directory)
        generated = temp / "generated"
        run(sys.executable, helper, checkout, generated)
        generated_files = files(generated)
        require(generated_files[REL] == pins["patchedSha256"] != pins["originalSha256"],
                "materialized patched assembly hash mismatch")
        require(generated_files[pins["file"]] == pins["sha256"],
                "materialized patch missing or changed")
        # The original licensed tree must agree byte-for-byte on every
        # non-patched input; no undocumented changes to other port files.
        originals = {"LICENSE.md", "LICENSE_NOTICE.md"}
        originals |= {str(path.relative_to(checkout))
                      for path in (checkout / "GCC/RP2350_RISC-V").rglob("*") if path.is_file()}
        require(set(generated_files) == originals | {pins["file"]}, "generated port file list mismatch")
        for name in originals - {REL}:
            require(digest((checkout / name).read_bytes()) == generated_files[name],
                    f"undocumented change to upstream input {name}")
        run(sys.executable, helper, checkout, generated)
        require(files(generated) == generated_files, "repeat materialization changed bytes")
        with tarfile.open(archive, "r:gz") as data:
            actual = {}
            for member in data.getmembers():
                if member.isdir():
                    continue
                require(member.isfile() and member.name not in actual,
                        "non-file/duplicate corresponding-source archive entry")
                actual[member.name] = digest(data.extractfile(member).read())
        require(actual == generated_files, "published archive differs from exact build port tree/patch/notices")
        # Negative fixtures are isolated, never touch the original checkout.
        (generated / REL).write_bytes(b"invalid generated port")
        output = run(sys.executable, helper, checkout, generated, ok=False)
        require("Generated port differs" in output, f"wrong corrupted-output rejection: {output}")
        require((generated / REL).read_bytes() == b"invalid generated port",
                "materializer overwrote a corrupted destination")
        clone = temp / "clone"
        run("git", "clone", "--shared", "--no-hardlinks", "--no-checkout", checkout, clone)
        run("git", "-C", clone, "checkout", "--detach", revision)
        (clone / REL).write_bytes(original + b"\n/* dirty test fixture */\n")
        output = run(sys.executable, helper, clone, temp / "dirty", ok=False)
        require("pristine" in output and not (temp / "dirty").exists(),
                f"wrong dirty-source rejection: {output}")
        run("git", "-C", clone, "restore", REL)
        run("git", "-C", clone, "-c", "user.name=QA fixture", "-c",
            "user.email=qa@example.invalid", "commit", "--allow-empty", "-m", "wrong revision fixture")
        output = run(sys.executable, helper, clone, temp / "wrong", ok=False)
        require("Wrong pinned" in output and not (temp / "wrong").exists(),
                f"wrong revision rejection: {output}")
    require((checkout / REL).read_bytes() == original and
            not run("git", "-C", checkout, "status", "--porcelain", "--ignored", "--untracked-files=all"),
            "shared original port changed")
    print("PASS: exact pinned upstream/patch/generated and published corresponding source; negative fixtures rejected.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    verify(args.checkout, args.archive)
