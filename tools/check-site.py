#!/usr/bin/env python3
"""Fail closed on generated local HTML/asset routes, duplicate IDs and anchors."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
import sys
import json
import hashlib
import runpy
sys.dont_write_bytecode = True
from board_profiles import verify_rv32_profile, verify_prior_assets

SITE = Path(__file__).resolve().parents[1] / "site"

class Page(HTMLParser):
    def __init__(self, path):
        super().__init__(convert_charrefs=True)
        self.path = path
        self.ids = set()
        self.refs = []
        self.errors = []
    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if ident := fields.get("id"):
            if ident in self.ids:
                self.errors.append(f"{self.path}: duplicate id {ident!r}")
            self.ids.add(ident)
        for attribute in ("href", "src"):
            if fields.get(attribute):
                self.refs.append(fields[attribute])
    handle_startendtag = handle_starttag

def main():
    pages = {}
    for path in sorted(SITE.rglob("*.html")):
        if "assets" in path.relative_to(SITE).parts or "sources" in path.relative_to(SITE).parts:
            continue
        page = Page(path.relative_to(SITE))
        page.feed(path.read_text(encoding="utf-8"))
        pages[path.resolve()] = page
    if not pages:
        raise SystemExit("No generated pages")
    errors = [error for page in pages.values() for error in page.errors]
    # The hardware export is a source project, not precompiled learner code.
    # Reject missing or stale common kit files before publishing.
    kit_path = SITE / "assets" / "pico2-kit.json"
    try:
        expected_kit = runpy.run_path(str(SITE.parent / "tools/package-pico2-lesson.py"))["kit"]()
        if json.loads(kit_path.read_text()) != expected_kit:
            errors.append("Pico 2 source kit is stale or mismatched")
    except (OSError, ValueError) as exc:
        errors.append(f"Cannot validate Pico 2 source kit: {exc}")
    # Validate the exact generated board-target payloads referenced by the
    # manifest, and reject stale worker/build/converter scripts before Pages.
    try:
        manifest = json.loads((SITE / "assets/manifest.json").read_text())
        board = manifest["pico2"]
        if board["target"] != "rp2350-riscv":
            raise ValueError("Incorrect board firmware target")
        for name, path in (("workerSha256", "pico2-worker.js"),
                           ("builderSha256", "pico2/build.js"),
                           ("converterSha256", "pico2/uf2.js")):
            if hashlib.sha256((SITE / path).read_bytes()).hexdigest() != board[name]:
                raise ValueError(f"Stale Pico 2 script {path}")
        if set(board["profiles"]) != {"actual", "model", "actual-memory"}:
            raise ValueError("Incorrect fixed board profiles")
        if set(board["scenarioProfiles"]) != set(board["scenarios"]):
            raise ValueError("Incomplete board scenario profile mapping")
        for token in ("actual", "model", "actual-memory"):
            profile = board["profiles"][token]
            headers = json.loads((SITE / "assets" / profile["headers"]).read_text())
            verify_rv32_profile(profile, token, headers[profile["configPath"]], board["pins"]["portPatch"]["patchedSha256"])
            verify_prior_assets(SITE / "assets/pico2-rv32" / token, token)
            for field in ("headers", "runtime", "script"):
                name = board["profiles"][token][field]
                target = (SITE / "assets" / name).resolve()
                if not target.is_relative_to((SITE / "assets/pico2-rv32" / token).resolve()):
                    raise ValueError(f"Invalid Pico 2 path {name}")
                data = target.read_bytes()
                if manifest["assets"][name] != {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}:
                    raise ValueError(f"Stale Pico 2 asset {name}")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        errors.append(f"Cannot validate browser Pico 2 firmware assets: {exc}")
    refs = 0
    for path, page in pages.items():
        for reference in page.refs:
            url = urlsplit(reference)
            if url.scheme or url.netloc:
                continue  # optional external references aren't required to run
            refs += 1
            if url.path.startswith("/"):
                errors.append(f"{page.path}: absolute site path {reference!r} breaks project subpath")
                continue
            target = (path.parent / unquote(url.path)).resolve() if url.path else path
            if not target.is_relative_to(SITE.resolve()):
                errors.append(f"{page.path}: reference escapes site {reference!r}")
                continue
            if target.is_dir():
                target /= "index.html"
            if not target.is_file():
                errors.append(f"{page.path}: missing local reference {reference!r}")
                continue
            if url.fragment and target in pages and unquote(url.fragment) not in pages[target].ids:
                errors.append(f"{page.path}: missing anchor {reference!r}")
    if errors:
        print("\n".join(errors), file=sys.stderr)
        raise SystemExit(1)
    print(f"PASS local routes/assets/anchors: {len(pages)} pages, {refs} references")

if __name__ == "__main__":
    main()
