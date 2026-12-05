#!/usr/bin/env python3
"""Materialize the exact licensed RISC-V port + one audited patch.

The original checkout is read-only. Build and corresponding-source archive
use the same materializer; the destination is generated, not learner code.
"""
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REL = 'GCC/RP2350_RISC-V/portASM.S'
PINS = ROOT / 'firmware/pico2/browser-rv32/pins.json'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def git(checkout, *args):
    return subprocess.check_output(['git', '-C', str(checkout), *args])


def materialize(checkout, destination):
    revision = json.loads((ROOT / 'firmware/pico2/pins.json').read_text())['community']['commit']
    pin = json.loads(PINS.read_text())['portPatch']
    patch = PINS.with_name(pin['file'])
    if git(checkout, 'rev-parse', 'HEAD').decode().strip() != revision:
        raise ValueError('Wrong pinned community port revision')
    if git(checkout, 'status', '--porcelain', '--ignored', '--untracked-files=all'):
        raise ValueError('Community port checkout must be pristine')
    if digest(checkout / REL) != pin['originalSha256'] or digest(patch) != pin['sha256']:
        raise ValueError('Unrecognized original port source or patch')
    # Never create output inside the shared cache/checkout (including symlinks).
    checkout, destination = checkout.resolve(), destination.resolve()
    if destination == checkout or checkout in destination.parents or destination in checkout.parents:
        raise ValueError('Output must be isolated from the original checkout')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.pico2-port-', dir=destination.parent) as temporary:
        work = Path(temporary) / 'port'
        work.mkdir()
        data = git(checkout, 'archive', revision, 'GCC/RP2350_RISC-V', 'LICENSE.md', 'LICENSE_NOTICE.md')
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            # The pinned upstream tree contains regular files and directories
            # only. Reject any changed member type before extracting.
            for member in archive.getmembers():
                if not (member.isfile() or member.isdir()) or not (work / member.name).resolve().is_relative_to(work):
                    raise ValueError('Unexpected community archive member')
            for member in archive.getmembers():
                path = work / member.name
                if member.isdir():
                    path.mkdir(parents=True, exist_ok=True)
                else:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(archive.extractfile(member).read())
                    path.chmod(member.mode & 0o777)
        env = {**os.environ, 'GIT_CEILING_DIRECTORIES': str(work.parent)}
        subprocess.run(['git', 'apply', '--no-index', str(patch)], cwd=work, env=env, check=True)
        if digest(work / REL) != pin['patchedSha256']:
            raise ValueError('Patched port identity mismatch')
        (work / pin['file']).write_bytes(patch.read_bytes())
        if destination.exists():
            def files(directory):
                entries = list(directory.rglob('*'))
                if any(p.is_symlink() or not (p.is_file() or p.is_dir()) for p in entries):
                    raise ValueError('Unexpected generated port member')
                return {str(p.relative_to(directory)): digest(p) for p in entries if p.is_file()}
            if not destination.is_dir() or files(work) != files(destination):
                raise ValueError('Generated port differs; use a fresh build/output directory')
        else:
            work.rename(destination)
    print(f'PASS: pinned community port {revision} + {pin["file"]} ({pin["patchedSha256"]})')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: prepare-pico2-rv32-port.py COMMUNITY_CHECKOUT FRESH_OUTPUT')
    materialize(Path(sys.argv[1]), Path(sys.argv[2]))
