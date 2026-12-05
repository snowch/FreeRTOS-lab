#!/usr/bin/env python3
"""Build a private, exact memory profile proposal. Not for release staging."""
from pathlib import Path
import hashlib
import json
import sys

ID = "freertos-memory-100hz"
SCENARIO = "memory_probe"
FEATURES = {
    "configSUPPORT_STATIC_ALLOCATION": 1,
    "configKERNEL_PROVIDED_STATIC_MEMORY": 1,
    "configUSE_MALLOC_FAILED_HOOK": 1,
    "INCLUDE_uxTaskGetStackHighWaterMark": 1,
}
CAPABILITIES = {"staticAllocation": True, "kernelProvidedStaticMemory": True,
                "mallocFailedHook": True, "stackWatermark": True}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError("Base configuration or worker changed; review the private probe")
    return text.replace(old, new)


def config(source, destination):
    text = source.read_text()
    for name in FEATURES:
        if name in text:
            raise ValueError("Base configuration must remain unchanged and memory-disabled")
    text = replace_once(text, "#define configSUPPORT_DYNAMIC_ALLOCATION 1",
                        "#define configSUPPORT_DYNAMIC_ALLOCATION 1\n" +
                        "\n".join(f"#define {name} {value}" for name, value in FEATURES.items()))
    destination.write_text(text)


def verify(site, header):
    assets = site / "assets"
    manifest = json.loads((assets / "manifest.json").read_text())
    if manifest["kernelRevision"] != "0adc196d4bd52a2d91102b525b0aafc1e14a2386":
        raise ValueError("Wrong generated kernel revision")
    if digest((site / "worker.js").read_bytes()) != manifest["workerSha256"]:
        raise ValueError("Wrong production worker")
    for name, entry in manifest["assets"].items():
        data = (assets / name).read_bytes()
        if entry != {"bytes": len(data), "sha256": digest(data)}:
            raise ValueError("Wrong production asset: " + name)
    profile = manifest["profiles"][ID]
    cfg = "/profiles/" + ID + "/FreeRTOSConfig.h"
    sources = json.loads((assets / "sources.json").read_text())
    if (profile["configPath"] != cfg or sources[cfg] != header.read_text()
            or digest(header.read_bytes()) != profile["configSha256"]
            or manifest["scenarioProfiles"][SCENARIO] != [ID]
            or any(profile.get(key) is not True for key in CAPABILITIES)):
        raise ValueError("Wrong production memory profile")
    expected = ["profiles/" + ID + "/" + name for name in
                ("start.o", "support.o", "tasks.o", "queue.o", "event_groups.o",
                 "list.o", "heap_4.o", "port.o", "portASM.o")] + ["console.o"]
    if profile["objects"] != expected:
        raise ValueError("Wrong production memory objects")
    if sources.get("/memory_probe.c") != (Path(__file__).parent / "static-queue.c").read_text():
        raise ValueError("Wrong independent memory probe source")
    for token, prior in manifest["profiles"].items():
        if token != ID and any(key in prior for key in CAPABILITIES):
            raise ValueError("Memory capabilities leaked into old profile: " + token)


def bind(site, header):
    assets = site / "assets"
    path = assets / "manifest.json"
    manifest = json.loads(path.read_text())
    if manifest["kernelRevision"] != "0adc196d4bd52a2d91102b525b0aafc1e14a2386":
        raise ValueError("Wrong base kernel revision")
    worker = site / "worker.js"
    if digest(worker.read_bytes()) != manifest["workerSha256"]:
        raise ValueError("Wrong generated base worker")
    # Exact old base assets verified; new objects are freshly compiled above.
    for name, entry in manifest["assets"].items():
        data = (assets / name).read_bytes()
        if entry != {"bytes": len(data), "sha256": digest(data)}:
            raise ValueError("Wrong generated base asset: " + name)
    sources_path = assets / "sources.json"
    sources = json.loads(sources_path.read_text())
    old = manifest["profiles"]["freertos-browser"]
    if digest(sources[old["configPath"]].encode()) != old["configSha256"] or old["timersEnabled"] is not False:
        raise ValueError("Wrong base profile configuration")
    if ID in manifest["profiles"] or SCENARIO in manifest["scenarios"]:
        raise ValueError("Use unchanged pre-memory base site")
    cfg = "/profiles/" + ID + "/FreeRTOSConfig.h"
    text = header.read_text()
    sources[cfg] = text
    sources_path.write_text(json.dumps(sources, sort_keys=True, separators=(",", ":")))
    # The memory profile binds independent objects and exact typed capability
    # markers. There is deliberately no selectable/public scenario on this site.
    profile = dict(old)
    profile.update(configPath=cfg, configSha256=digest(text.encode()),
                   objects=["profiles/" + ID + "/" + name if name != "console.o" else name
                            for name in old["objects"]],
                   setupPaths=[cfg, *old["setupPaths"][1:]], **CAPABILITIES)
    manifest["profiles"][ID] = profile
    manifest["scenarios"][SCENARIO] = "freertos-browser"
    manifest["scenarioProfiles"][SCENARIO] = [ID]
    for name in ["sources.json", *profile["objects"]]:
        data = (assets / name).read_bytes()
        manifest["assets"][name] = {"bytes": len(data), "sha256": digest(data)}
    # Temporary independent allowlist, no browser execution implementation
    # or returned result changed. Actual compiler/linker/emulator logic is
    # byte-for-byte the production worker except these profile declarations.
    worker_text = worker.read_text()
    worker_text = replace_once(worker_text,
        "'freertos-timers-daemon-3-100hz':[true,true,100],",
        "'freertos-timers-daemon-3-100hz':[true,true,100],\n    'freertos-memory-100hz':[true,true,100],")
    worker_text = replace_once(worker_text, "const TIMER_SCENARIOS=Object.freeze({",
        "const TIMER_SCENARIOS=Object.freeze({\n    memory_probe:['freertos-memory-100hz'],")
    worker_text = replace_once(worker_text, "allowed.some(id=>Object.hasOwn(TIMER_PROFILES,id))",
        "allowed.some(id=>Object.hasOwn(TIMER_PROFILES,id)||id==='freertos-memory-100hz')")
    worker_text = replace_once(worker_text,
        "timersEnabled:timer!==null,timerDaemonPriority:timer,timerQueueLength:timer===null?null:3,timerStackDepthWords:timer===null?null:256,",
        "timersEnabled:timer!==null,timerDaemonPriority:timer,timerQueueLength:timer===null?null:3,timerStackDepthWords:timer===null?null:256,\n"
        "            ...(id==='freertos-memory-100hz'?{staticAllocation:true,kernelProvidedStaticMemory:true,mallocFailedHook:true,stackWatermark:true}:{}),")
    worker.write_text(worker_text)
    manifest["workerSha256"] = digest(worker.read_bytes())
    path.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    print("Private memory profile config:", profile["configSha256"], "manifest:", digest(path.read_bytes()))


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] not in ("config", "bind", "verify"):
        raise SystemExit("Usage: private-profile.py config BASE_HEADER OUTPUT_HEADER | bind|verify PRIVATE_SITE MEMORY_HEADER")
    {"config": config, "bind": bind, "verify": verify}[sys.argv[1]](Path(sys.argv[2]), Path(sys.argv[3]))
