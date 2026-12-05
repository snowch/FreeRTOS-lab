#!/usr/bin/env python3
"""Validate canonical lesson manifests and generate the static course pages.

Run from anywhere. The generated HTML/JSON belongs to the Pages artifact,
not version control. Workbench, runtime and content remain separate sources.
"""
from __future__ import annotations

import argparse
import html
import json
import re
import shutil
from pathlib import Path
from string import Template

ROOT = Path(__file__).resolve().parents[1]
CONTENT = ROOT / "content" / "chapters"
SITE = ROOT / "site"
TEMPLATE = Template((ROOT / "tools/templates/workbench.html").read_text(encoding="utf-8"))
SLUG = re.compile(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*\Z")
MODE_LABELS = {
    "freertos-browser": "FreeRTOS (browser) · RV32 emulated CPU",
    "concept-model": "Concept model",
}
MODE_DESCRIPTIONS = {
    "freertos-browser": "Actual FreeRTOS V11.2.0 on a single emulated RISC-V CPU. A tick corresponds to 10,000 modeled timer increments in this fixed profile. Ticks are modeled time, not browser elapsed milliseconds, Pico 2 measurements or a real-time guarantee.",
    "concept-model": "Original C teaching model compiled and executed in the browser, with no FreeRTOS kernel linked. Logical slots advance according to the program’s explicit rules and assumptions, not the emulator instruction count, FreeRTOS ticks, browser elapsed milliseconds or hardware time.",
}
SCHEMAS = {
    "freertos-browser": {"periodic", "deadlines", "comparison", "accumulators", "lifecycle", "scheduling", "timing", "contexts", "kernel-selection", "queue", "shared-update", "context-protection", "single-owner", "synchronization", "priority-inversion", "notifications", "event-group", "isr-deferred", "software-timers", "liveness-locks", "liveness-retry", "snapshot-overload", "memory-queue", "memory-heap", "memory-stack", "observed-response"},
    "concept-model": {"comparison", "wrap-model", "ready-model", "interleaving-model", "fragmentation-model", "response-calculator", "jitter-calculator"},
}
TIMER_SCENARIO_PROFILES = {
    "ch13-one-shot-and-periodic-timers": ["freertos-timers-daemon-3-100hz"],
    "ch13-timer-callback-under-load": ["freertos-timers-daemon-1-100hz", "freertos-timers-daemon-3-100hz"],
    "ch13-timer-command-queue": ["freertos-timers-daemon-1-100hz"],
}
MEMORY_SCENARIO_PROFILES = {
    "ch15-static-or-dynamic-queue": ["freertos-memory-100hz"],
    "ch15-bounded-heap-allocation-failure": ["freertos-memory-100hz"],
    "ch15-stack-headroom-and-watermark": ["freertos-memory-100hz"],
}
PROFILE_IDS = {
    "freertos-browser": {"freertos-browser", "freertos-noslice-100hz", "freertos-cooperative-100hz", "freertos-preemptive-200hz"},
    "concept-model": {"concept-model"},
}
SETUP = {
    "freertos-browser": ("Target setup (read-only)", "Fixed setup for this browser target: single RV32 machine, FreeRTOS RISC-V port, machine-timer tick, 1 MiB emulated RAM. The kernel and port objects are prebuilt. Each run compiles the edited application and links it to those fixed objects. Only main.c is editable."),
    "concept-model": ("Model setup (read-only)", "The original C model runs on the same emulated CPU, with a different startup and support profile and no kernel objects. The C program itself controls logical slots. Only main.c is editable."),
}
TEXT_FIELDS = (
    "goal", "firstRun", "context", "prediction", "run", "inspect", "edit", "interpret",
    "exercise", "hint", "transfer",
)
EXPERIMENTS = [
    {
        "scenario": "starter", "title": "Two-task queue starter", "events": "experiment", "mode": "freertos-browser",
        "description": "A sender passes values through a queue to a receiver. Run once; then change 37+count++ to 53+count++ in the sender and run again. Compare the first received value. This program loops until the capture step limit.",
    },
    {
        "scenario": "reference", "title": "Priority inheritance", "events": "experiment", "mode": "freertos-browser",
        "description": "Run the mutex experiment, then change SENSOR_VALUE 731 to SENSOR_VALUE 9927 and run again. Compare the final received value and inspect the application checkpoints and kernel switch hook.",
    },
    {
        "scenario": "busy", "title": "Timer and preemption", "events": "experiment", "mode": "freertos-browser",
        "description": "Two busy-loop tasks share one CPU. Observe kernel switch records and the application’s timer-hook checkpoint; the high-priority task waits for a notification.",
    },
]


def need(condition: bool, where: str, reason: str) -> None:
    if not condition:
        raise ValueError(f"{where}: {reason}")


def string(value: object, where: str) -> str:
    need(isinstance(value, str) and bool(value.strip()), where, "expected a nonempty string")
    return value


def learner_text(value: object, where: str) -> str:
    """Required course instructions must not send a learner out to the web."""
    text = string(value, where)
    need(not re.search(r"https?://|\bwww\.|(?:^|[\s(])//[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#]|\b)", text, re.IGNORECASE),
         where, "external references belong only in optional chapter provenance; provide required guidance locally")
    return text


def string_list(value: object, where: str, *, nonempty: bool = False) -> list[str]:
    need(isinstance(value, list), where, "expected a list")
    actual = [string(item, f"{where}[{i}]") for i, item in enumerate(value)]
    need(not nonempty or bool(actual), where, "must not be empty")
    need(len(actual) == len(set(actual)), where, "duplicate entries")
    return actual


def read_manifest(path: Path) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"{path.relative_to(ROOT)}: {exc}") from exc
    need(isinstance(value, dict), str(path), "expected an object")
    return value


def load_chapters() -> list[dict]:
    chapters: list[dict] = []
    known_ids: set[str] = set()
    scenarios = {item["scenario"] for item in EXPERIMENTS}
    manifests = sorted(CONTENT.glob("*/manifest.json"))
    need(bool(manifests), str(CONTENT), "no canonical chapter manifests")
    for path in manifests:
        where = str(path.relative_to(ROOT))
        chapter = read_manifest(path)
        number = chapter.get("chapter")
        need(type(number) is int and 1 <= number <= 21, where, "chapter must be an integer from 1 to 21")
        need(path.parent.name == f"{number:02d}", where, "chapter number must match manifest directory")
        need(number == len(chapters) + 1, where, "chapters must be sequential from 1")
        learner_text(chapter.get("title"), f"{where}.title")
        string(chapter.get("provenance"), f"{where}.provenance")
        lessons = chapter.get("lessons")
        need(isinstance(lessons, list) and bool(lessons), where, "lessons must be a nonempty list")
        for index, lesson in enumerate(lessons):
            loc = f"{where}.lessons[{index}]"
            need(isinstance(lesson, dict), loc, "expected an object")
            ident = string(lesson.get("id"), f"{loc}.id")
            need(bool(SLUG.fullmatch(ident)) and ident not in known_ids, loc, "invalid or duplicate lesson ID")
            scenario = string(lesson.get("scenario"), f"{loc}.scenario")
            need(scenario == f"ch{number}-{ident}" and scenario not in scenarios, loc, "invalid or duplicate scenario ID")
            learner_text(lesson.get("title"), f"{loc}.title")
            need(type(lesson.get("minutes")) is int and 1 <= lesson["minutes"] <= 120, loc, "invalid estimated minutes")
            mode = lesson.get("mode")
            need(isinstance(mode, str) and mode in SCHEMAS, loc, "execution mode is not qualified by this workbench")
            need(isinstance(lesson.get("events"), str) and lesson["events"] in SCHEMAS[mode], loc, "unsupported event schema for this mode")
            profiles = string_list(lesson.get("profiles", [mode]), f"{loc}.profiles", nonempty=True)
            fixed_choices = (TIMER_SCENARIO_PROFILES | MEMORY_SCENARIO_PROFILES).get(scenario)
            if fixed_choices is not None:
                need(mode == "freertos-browser" and profiles == fixed_choices, loc,
                     "lesson requires its exact qualified fixed configuration profiles")
            else:
                need(profiles[0] == mode and set(profiles) <= PROFILE_IDS[mode], loc,
                     "profiles must start with the default and list only qualified fixed configurations for this mode")
            lesson["profiles"] = profiles
            if "comparisonKind" in lesson:
                need(lesson["events"] == "comparison" and lesson["comparisonKind"] in {"button", "waiting"},
                     loc, "comparisonKind must be button or waiting for a comparison")
                need(mode == "freertos-browser" or lesson["comparisonKind"] == "button",
                     loc, "waiting comparison requires the actual kernel mode")
            if "taskLabels" in lesson:
                labels = lesson["taskLabels"]
                need(isinstance(labels, dict) and bool(labels), loc, "taskLabels must be a nonempty object")
                for key, name in labels.items():
                    need(bool(re.fullmatch(r"0|[1-9][0-9]*", key)) and int(key) <= 0xffffffff,
                         loc, "task label keys must be unsigned numeric tags")
                    learner_text(name, f"{loc}.taskLabels[{key}]")
                need(len(set(labels.values())) == len(labels), loc, "duplicate task labels")
            prerequisites = string_list(lesson.get("prerequisites"), f"{loc}.prerequisites")
            need(set(prerequisites) <= (known_ids | {"basic-c"}), loc, "prerequisites must be known earlier lesson IDs")
            for i, objective in enumerate(string_list(lesson.get("objectives"), f"{loc}.objectives", nonempty=True)):
                learner_text(objective, f"{loc}.objectives[{i}]")
            for field in TEXT_FIELDS:
                learner_text(lesson.get(field), f"{loc}.{field}")
            definitions = lesson.get("definitions")
            need(isinstance(definitions, list) and bool(definitions), loc, "definitions must be nonempty")
            terms = []
            for i, definition in enumerate(definitions):
                need(isinstance(definition, dict), loc, "definition must be an object")
                terms.append(learner_text(definition.get("term"), f"{loc}.definitions[{i}].term"))
                learner_text(definition.get("meaning"), f"{loc}.definitions[{i}].meaning")
            need(len(set(terms)) == len(terms), loc, "duplicate definitions")
            assessment = lesson.get("assessment")
            need(isinstance(assessment, dict), loc, "assessment is required")
            learner_text(assessment.get("prompt"), f"{loc}.assessment.prompt")
            learner_text(assessment.get("answer"), f"{loc}.assessment.answer")
            source = string(lesson.get("source"), f"{loc}.source")
            source_path = (path.parent / source).resolve()
            need(not Path(source).is_absolute() and source_path.is_relative_to(path.parent.resolve()),
                 loc, "source must remain in chapter directory")
            need(source_path.is_file() and source_path.suffix == ".c", loc, "source must be an existing .c file")
            code = source_path.read_text(encoding="utf-8")
            need(bool(re.search(r"\bint\s+main\s*\(", code)) and "#include" in code,
                 loc, "source must be a complete C program (compile tests establish actual buildability)")
            lesson["route"] = f"chapters/{number:02d}/{ident}/"
            lesson["chapter"] = number
            known_ids.add(ident)
            scenarios.add(scenario)
        chapters.append(chapter)
    return chapters


def e(value: object) -> str:
    return html.escape(str(value), quote=True)


def inline(text: str) -> str:
    # References and inline C identifiers are authored plain text. Only safe
    # HTTP(S) links and paired backticks are recognized; HTML stays escaped.
    pieces = re.split(r"(`[^`\n]+`|https?://[^\s<>)`]+)", text)
    return "".join(
        (f"<code>{e(piece[1:-1])}</code>" if piece.startswith("`") else
         f'<a href="{e(piece)}" data-online-only="true">{e(piece)}</a>') if i % 2 else e(piece)
        for i, piece in enumerate(pieces)
    )


def first_run(text: str) -> str:
    # Emphasize the real action and observation, without accepting HTML.
    return "".join(f"<strong>{e(piece)}</strong>" if i % 2 else inline(piece)
                   for i, piece in enumerate(re.split(r"(Build & run|Console)", text)))


def paragraphs(text: str) -> str:
    return "\n".join(f"<p>{inline(part.strip())}</p>" for part in re.split(r"\n\s*\n", text) if part.strip())


def script_json(value: object) -> str:
    # Inert JSON inside script elements: prevent closing the element even if
    # an authored text happens to contain markup.
    return json.dumps(value, ensure_ascii=False).replace("<", "\\u003c").replace("&", "\\u0026")


def icon(name: str) -> str:
    # Unmodified upstream path data; local licence and provenance in site/icons.
    svg = (SITE / "icons" / (name + ".svg")).read_text(encoding="utf-8").strip()
    return svg.replace("<svg ", f'<svg class="symbol {name}-symbol" aria-hidden="true" focusable="false" ', 1)


def page(title: str, body: str, prefix: str, *, stage: str = "Active development",
         workbench: dict | None = None) -> str:
    extra_scripts = ""
    config = ""
    if workbench is not None:
        extra_scripts = "\n".join(
            f'<script defer src="{prefix}{name}.js"></script>'
            for name in ("observations", "zip", "source-import", "workbench")
        )
        config = f'<script id="workbench-config" type="application/json">{script_json(workbench)}</script>'
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)} — FreeRTOS Lab</title>
<link rel="icon" type="image/svg+xml" href="{prefix}icons/terminal.svg">
<link rel="stylesheet" href="{prefix}workbench.css">
<link rel="stylesheet" href="{prefix}offline.css">
<script defer src="{prefix}theme.js"></script>
<script defer src="{prefix}offline.js"></script>
{extra_scripts}
</head>
<body>
<a href="#main" class="skip-link">Skip to main content</a>
<header class="site-header"><div class="shell site-bar">
  <a class="site-name" href="{prefix or "./"}"><span class="course-mark" aria-hidden="true">RT</span><span class="site-wordmark"><span>FreeRTOS Lab</span><small>Embedded C · {e(stage)}</small></span></a>
  <div class="header-controls">
    <button id="runner-control" type="button" aria-haspopup="dialog"><span class="runner-symbol">{icon("terminal")}<span id="runner-badge" class="runner-badge" data-state="idle" aria-hidden="true"></span></span>Code runner <span class="visually-hidden" id="runner-label">Not initialized</span></button>
    <button id="offline-control" type="button" aria-haspopup="dialog" aria-controls="offline-dialog" disabled>Offline</button>
    <button id="theme-control" type="button" aria-label="Switch theme">{icon("dark_mode")}{icon("light_mode")}<span class="visually-hidden">Theme</span></button>
  </div>
</div></header>
<dialog id="runner-dialog" aria-labelledby="runner-heading">
  <div class="dialog-heading"><h2 id="runner-heading">Code runner</h2><button id="close-runner-dialog" type="button">Close</button></div>
  <p><strong id="runner-state">Not initialized</strong></p>
  <p id="runner-detail">Choose a lesson or playground program. A local worker starts only when you build or run C.</p>
  <p class="hint">C builds and execution, including available Pico 2 firmware builds, take place in a disposable browser worker; it is released after each build or run. Save the verified course once with Offline while online to run all included programs without a connection. No server compiler or separate toolchain is used.</p>
  <section class="secondary"><h3>Theme settings</h3>
    <label for="theme-select">Theme preference</label><select id="theme-select"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select>
  </section>
</dialog>
<main id="main" class="shell">{body}
<footer><p>FreeRTOS Lab is under active development. Browser execution is not a physical hardware measurement. Pico 2 projects are optional; physical board measurements are not verified.</p>
<p class="hint">Optional provenance and licence notices (large corresponding source archives require internet): <a href="{prefix}sources/THIRD-PARTY.md">Compiler and linker licences / corresponding source</a> · <a href="{prefix}sources/RUNTIME-PROVENANCE.md">Kernel, emulator and build provenance</a> · <a href="{prefix}sources/pico-rv32-PROVENANCE.md">Pico 2 firmware sources and provenance</a> · <a href="{prefix}experiment/">Runtime qualification experiment</a> · <a href="{prefix}icons/LICENSE.txt">Material Symbols licence</a> · <a href="{prefix}fonts/README.txt">IBM Plex fonts and licences</a></p>
</footer>
</main>
{config}
</body>
</html>
"""


def mode_panel(mode: str = "freertos-browser", experiment: bool = False, schema: str = "") -> str:
    if mode == "mixed":
        return """<aside class="mode" aria-label="Execution modes">
<strong>Two clearly labelled execution modes</strong>
<p><strong>FreeRTOS (browser)</strong> runs the actual FreeRTOS kernel on an emulated RV32 CPU. <strong>Concept model</strong> compiles and runs original C teaching models without a kernel. Each experiment declares its time domain; neither represents physical board measurements.</p></aside>"""
    end = " This is a limited runtime qualification experiment, not a finished chapter." if experiment else ""
    description = MODE_DESCRIPTIONS[mode]
    if schema == "fragmentation-model":
        description = "Original C teaching model compiled and executed without a FreeRTOS kernel. Logical memory slots and layout phases follow the original C rules; they are not a kernel heap map, elapsed time, addresses or board measurements."
    if schema == "response-calculator":
        description = "Original C teaching model compiled and executed without a FreeRTOS kernel. Logical service slots and conditional integer response candidates follow explicit assumptions, not measured CPU demand, elapsed time, or hardware measurements."
    if schema == "jitter-calculator":
        description = "Original C teaching model compiled and executed without a FreeRTOS kernel. Conditional integer analysis quantities follow explicit assumptions; there is no recorded execution schedule, elapsed time, kernel tick measurement or hardware result."
    if schema in {"ready-model", "interleaving-model"}:
        unit = "decision" if schema == "ready-model" else "operation"
        description = f"Original C teaching model compiled and executed without a FreeRTOS kernel. Logical {unit} indices follow the original C rules; they are not elapsed time, kernel ticks or board measurements."
    return f'''<details id="execution-mode" class="mode-detail secondary" data-mode="{e(mode)}">
<summary><span id="mode-label">{e(MODE_LABELS[mode])}</span></summary>
<p id="mode-description">{e(description + end)}</p>
</details>'''


def workbench_markup(items: list[dict], *, result_guidance: str = "", pico2_qualified: bool = False, experiment: bool = False) -> str:
    options = "\n".join(
        f'<option value="{e(item["scenario"])}"{(" selected" if index == 0 else "")}>{e(item["title"] + (" — Concept model" if item["mode"] == "concept-model" and len(items) > 1 else ""))}</option>'
        for index, item in enumerate(items)
    )
    return TEMPLATE.substitute(
        options=options,
        scenario_hidden="hidden" if len(items) == 1 else "",
        hardware_hidden="" if pico2_qualified else "hidden",
        mode_detail=mode_panel(items[0]["mode"], experiment=experiment, schema=items[0]["events"]),
        result_guidance=result_guidance,
        setup_heading=e(SETUP[items[0]["mode"]][0]),
        setup_description=e(SETUP[items[0]["mode"]][1]),
    )


def lesson_item(lesson: dict) -> dict:
    return {
        "scenario": lesson["scenario"],
        "title": lesson["title"],
        "events": lesson["events"],
        "mode": lesson["mode"],
        "profiles": lesson["profiles"],
        "taskLabels": lesson.get("taskLabels", {"1": "Sensor", "2": "Status"}),
        "comparisonKind": lesson.get("comparisonKind", "button"),
        "description": lesson["run"] + "\n" + lesson["inspect"] + "\n" + lesson["edit"],
    }


def progress_markup(total: int) -> str:
    return f'<div class="course-progress"><label for="course-progress">Course progress: <span id="course-progress-label">0 of {total} published lessons complete</span></label><progress id="course-progress" value="0" max="{total}"></progress><p class="hint">Progress is saved locally on this device.</p></div>'


def course_row(chapters: list[dict], prefix: str, crumb: str, current: str = "", chapter_number: int | None = None) -> str:
    groups = []
    total = sum(len(chapter["lessons"]) for chapter in chapters)
    for chapter in chapters:
        lessons = chapter["lessons"]
        opened = " open" if any(item["id"] == current for item in lessons) else ""
        links = []
        for item in lessons:
            state = ' aria-current="page"' if item["id"] == current else ""
            links.append(f'<li data-course-lesson="{e(item["id"])}"><a href="{prefix}{e(item["route"])}"{state}>{e(item["title"])}</a> <span class="completion-mark" hidden>Complete</span></li>')
        groups.append(f'<details class="contents-chapter" data-course-chapter{opened}><summary>Chapter {chapter["chapter"]} · {e(chapter["title"])} <span data-chapter-progress>0/{len(lessons)} complete</span></summary><ol>{"".join(links)}</ol></details>')
    breadcrumb = f'<a href="{prefix}#chapter-{chapter_number}" title="{e(crumb)}">{e(crumb)}</a>' if chapter_number else e(crumb)
    return f'''<div class="course-row"><details id="course-contents">
<summary>Course lessons</summary><nav class="contents-list" aria-label="Course contents">
<a href="{prefix}">Course home</a> · <a href="{prefix}playground/">Playground</a>
{progress_markup(total)}
{"".join(groups)}
</nav></details><nav class="breadcrumbs" aria-label="Breadcrumb"><span aria-hidden="true">/</span> {breadcrumb}</nav></div>'''


REQUIRED_WALKTHROUGHS = {6: {"nested-calls-and-context", "kernel-list-selection"}, 12: {"tick-isr-wake-task"}}


def load_kernel_walkthrough(path: Path, source: Path | None = None) -> dict:
    """Local exact excerpts: checked against the build's pinned kernel export."""
    where = str(path.relative_to(ROOT))
    data = read_manifest(path)
    need(bool(re.fullmatch(r"[a-f0-9]{40}", data["kernelRevision"])), where, "invalid kernel revision")
    notice = string(data["notice"], where + " licence")
    chapter = read_manifest(path.parent / "manifest.json")
    declared = {lesson["id"] for lesson in chapter["lessons"]}
    lessons = data["lessons"]
    need(isinstance(lessons, dict) and bool(lessons) and set(lessons) <= declared and
         REQUIRED_WALKTHROUGHS.get(chapter["chapter"], set()) <= set(lessons), where, "wrong lessons")
    for entries in lessons.values():
        need(isinstance(entries, list) and bool(entries), where, "missing source excerpts")
        for entry in entries:
            name, first, last, lines = (entry[key] for key in ("path", "firstLine", "lastLine", "lines"))
            need(isinstance(name, str) and bool(re.fullmatch(r"(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+\.(?:c|h|S)", name)) and
                 all(part not in {".", ".."} for part in name.split("/")), where, "unexpected source file")
            need(type(first) is int and type(last) is int and 0 < first <= last and isinstance(lines, list) and
                 len(lines) == last - first + 1 and all(isinstance(line, str) for line in lines), name, "invalid source excerpt")
            # A shared notice is allowed only if every source file has that
            # exact header. Individual ports with different headers carry
            # their own entry notice and are compared independently.
            license_notice = string(entry.get("notice", notice), name + " licence")
            need(all(term in license_notice for term in ("Copyright", "Permission is hereby granted", "THE SOFTWARE IS PROVIDED")),
                 name, "incomplete MIT copyright and licence notice")
            if source is not None:
                path_in_kernel = (source / name).resolve()
                need(path_in_kernel.is_relative_to(source.resolve()), name, "source path escapes pinned tree")
                actual = path_in_kernel.read_text(encoding="utf-8").splitlines()
                need(actual[first - 1:last] == lines, name, "pinned source excerpt differs")
                need("\n".join(actual[:len(license_notice.splitlines())]) + "\n" == license_notice, name, "pinned licence notice differs")
    return data


def load_kernel_walkthroughs(chapters: list[dict], source: Path | None = None, revision: str | None = None) -> dict:
    all_walkthroughs = {}
    for chapter in chapters:
        path = CONTENT / f'{chapter["chapter"]:02d}' / "kernel-walkthrough.json"
        if not path.is_file():
            need(chapter["chapter"] not in REQUIRED_WALKTHROUGHS, str(path), "required local walkthrough missing")
            continue
        data = load_kernel_walkthrough(path, source)
        if source is not None:
            need(revision == data["kernelRevision"], str(path), "kernel revision differs from build pin")
        for ident in data["lessons"]:
            need(ident not in all_walkthroughs, str(path), "duplicate walkthrough lesson")
            all_walkthroughs[ident] = data
    return all_walkthroughs


def kernel_walkthrough(lesson: dict, walkthroughs: dict) -> str:
    data = walkthroughs.get(lesson["id"])
    if data is None:
        return ""
    entries = []
    notices = {}
    for entry in data["lessons"][lesson["id"]]:
        title = f'{entry["path"]} · lines {entry["firstLine"]}–{entry["lastLine"]}'
        code = "\n".join(f'{line_no:4} | {line}' for line_no, line in enumerate(entry["lines"], entry["firstLine"]))
        entries.append(f'<details class="answer"><summary>{e(title)}</summary><pre class="source-excerpt" tabindex="0" aria-label="{e(title)}" aria-describedby="kernel-source-scroll-hint"><code>{e(code)}</code></pre></details>')
        notices.setdefault(entry.get("notice", data["notice"]), set()).add(entry["path"])
    licenses = "".join((f'<p>{e(", ".join(sorted(paths)))}</p>' if len(notices) > 1 else "") + f'<pre tabindex="0">{e(notice)}</pre>' for notice, paths in notices.items())
    return f'''<details class="answer" id="kernel-source-walkthrough" data-kernel-revision="{e(data['kernelRevision'])}">
<summary>Inspect pinned kernel source excerpts (offline)</summary>
<p>FreeRTOS Kernel V11.2.0 · revision <code>{e(data['kernelRevision'])}</code>. These are exact source excerpts from the selected kernel, with added line numbers. Compare them with the explanation above; surrounding code is omitted. This is source reading, not an inspection of live registers or kernel list contents.</p>
<p id="kernel-source-scroll-hint" class="hint">Code keeps its original line breaks. Scroll sideways inside each excerpt if needed; keyboard users can focus it and use the arrow keys.</p>
{"".join(entries)}
<details class="answer"><summary>Upstream MIT copyright and licence</summary>{licenses}</details></details>'''


def lesson_page(chapter: dict, lesson: dict, all_lessons: list[dict], index: int, chapters: list[dict], walkthroughs: dict) -> str:
    prefix = "../../../"
    previous = all_lessons[index - 1] if index else None
    following = all_lessons[index + 1] if index + 1 < len(all_lessons) else None
    known = {item["id"]: item for item in all_lessons}
    prerequisite_links = ", ".join(
        (f'<a href="{prefix}#c-preparation">Basic C</a>' if ident == "basic-c" else f'<a href="{prefix}{e(known[ident]["route"])}">{e(known[ident]["title"])}</a>')
        for ident in lesson["prerequisites"]
    ) or f'<a href="{prefix}#c-preparation">Basic C</a>; no earlier RTOS lesson'
    objectives = "".join(f"<li>{e(x)}</li>" for x in lesson["objectives"])
    definitions = "".join(f'<dt>{e(x["term"])}</dt><dd>{e(x["meaning"])}</dd>' for x in lesson["definitions"])
    source_guidance = f'''<section class="lesson-step" aria-labelledby="edit-heading"><h3 id="edit-heading">Change the program</h3><p class="hint">After building and inspecting the starter, make this change and build again.</p>{paragraphs(lesson["edit"])}</section>'''
    result_guidance = f'''<section class="lesson-step" aria-labelledby="inspect-heading"><h3 id="inspect-heading">What to inspect</h3>{paragraphs(lesson["inspect"])}</section>{source_guidance}'''
    config = {"key": "lesson:" + lesson["id"], "scenarios": [{**lesson_item(lesson), "description": lesson["title"]}]}
    previous_link = f'<a href="{prefix}{e(previous["route"])}">← {e(previous["title"])}</a>' if previous else f'<a href="{prefix}">← Course</a>'
    following_link = f'<a href="{prefix}{e(following["route"])}">{e(following["title"])} →</a>' if following else f'<a href="{prefix}playground/">Continue in playground →</a>'
    lesson_number = chapter["lessons"].index(lesson) + 1
    body = f'''{course_row(chapters, prefix, f"Chapter {lesson['chapter']} — {chapter['title']}", lesson["id"], lesson["chapter"])}
<div class="lesson-heading"><h1>{lesson["chapter"]}.{lesson_number} — {e(lesson["title"])}</h1></div>
<section class="lesson-lead" aria-label="Lesson goal and first run"><p><strong>Your goal:</strong> {inline(lesson["goal"])}</p><p>{first_run(lesson["firstRun"])}</p></section>
<details id="before-run" class="lesson-disclosure"><summary>Before you run: prediction and terms</summary>
<p class="hint">Estimated time: {lesson["minutes"]} min · Prerequisites: {prerequisite_links}</p>
<h3>Terms for this experiment</h3><dl class="definitions">{definitions}</dl>
<h3 id="prediction-heading">Predict, then run</h3>{paragraphs(lesson["prediction"])}{paragraphs(lesson["run"])}
<p class="hint">To save your current draft or restore the starter, open Editor tools below the Console. Use Download source and config (ZIP) to save it, or Reset to starter to restore the original.</p>
</details>
{workbench_markup(config["scenarios"], result_guidance=result_guidance, pico2_qualified=True)}
<details id="lesson-background" class="lesson-disclosure"><summary>Why this matters and learning objectives</summary>
<h2 id="context-heading">Why this matters</h2>{paragraphs(lesson["context"])}
<h3>By the end, you can</h3><ul>{objectives}</ul></details>
<section class="reading" aria-labelledby="interpret-heading"><h2 id="interpret-heading">Interpret what you observed</h2>{paragraphs(lesson["interpret"])}
{kernel_walkthrough(lesson, walkthroughs)}
<h2>Try it yourself</h2>{paragraphs(lesson["exercise"])}
<details class="answer"><summary>Hint</summary>{paragraphs(lesson["hint"])}</details>
<h2>Check your understanding</h2>{paragraphs(lesson["assessment"]["prompt"])}
<details class="answer"><summary>Reveal explanation</summary>{paragraphs(lesson["assessment"]["answer"])}</details>
<h2>Transfer to another problem</h2>{paragraphs(lesson["transfer"])}
<details class="answer"><summary>Authorship and optional references</summary><p class="hint">All instructions and exercises are included here; the upstream links below are optional and need internet.</p>{paragraphs(chapter["provenance"])}</details>
</section>
<div class="completion-controls"><button id="mark-complete" type="button" data-lesson-id="{e(lesson["id"])}" aria-pressed="false">Mark lesson complete</button><p class="hint" id="completion-status">Completion is recorded only when you choose this control.</p></div>
<nav class="lesson-navigation" aria-label="Lesson navigation">{previous_link}{following_link}</nav>'''
    return page(lesson["title"], body, prefix, workbench=config)


def landing(chapters: list[dict], total: int) -> str:
    groups = []
    jumps = []
    for chapter in chapters:
        lessons = chapter["lessons"]
        minutes = sum(item["minutes"] for item in lessons)
        jumps.append(f'<a class="chapter-jump" href="#chapter-{chapter["chapter"]}"><span class="chapter-number">{chapter["chapter"]}</span><strong>{e(chapter["title"])}</strong><small>{len(lessons)} lessons</small></a>')
        links = "".join(
            f'<li data-course-lesson="{e(item["id"])}"><a href="{e(item["route"])}">{e(item["title"])}</a> <span class="completion-mark" hidden>Complete</span><span>{item["minutes"]} min · {"Concept model" if item["mode"] == "concept-model" else "Browser kernel"}</span></li>'
            for item in lessons
        )
        groups.append(f'''<section class="chapter-card" id="chapter-{chapter["chapter"]}" data-course-chapter><p class="eyebrow">Chapter {chapter["chapter"]} · {minutes} min · <span data-chapter-progress>0/{len(lessons)} complete</span></p><h2>{e(chapter["title"])}</h2>
<ol class="lesson-list">{links}</ol></section>''')
    body = f'''{course_row(chapters, "./", "Course outline")}
<section class="landing-hero">
<p class="eyebrow">{total} lessons · {len(chapters)} chapters · Active development</p>
<h1>FreeRTOS Lab</h1>
<p class="intro">Understand how real-time tasks, scheduling and timing work by editing complete C programs and observing a genuine FreeRTOS kernel in your browser. No board or compiler installation required.</p>
<p>Prerequisites: basic C. No previous RTOS experience needed. All browser lessons run without a board; optional Pico 2 UF2 firmware builds in your browser. After flashing, open the board’s USB serial terminal to start its console lesson.</p>
<div class="landing-actions"><a class="button-link primary" href="{e(chapters[0]["lessons"][0]["route"])}">Start Chapter 1 →</a><a class="button-link" href="playground/">Open playground</a><span class="hint" id="landing-progress">0 of {total} lessons marked complete</span></div>
<div class="chapter-jumps">{"".join(jumps)}</div>
</section>
{mode_panel("mixed" if any(item["mode"] == "concept-model" for chapter in chapters for item in chapter["lessons"]) else "freertos-browser")}
<section class="reading"><h2>Learn offline</h2>
<p>While connected, open <strong>Offline</strong> in the header and choose <strong>Save offline copy</strong>. Wait until it says the verified copy is ready. You can then open the course, any included lesson (even one you have not visited), playground or runtime experiment on this browser without internet. Read the lessons, edit and build real C, inspect the console and trace, complete assessments, download source and config, and build Pico 2 UF2 firmware locally. No account, server compiler or native toolchain is needed.</p>
<p class="hint">Internet is needed for the initial save, optional updates and repairs. Your browser can clear local storage; keep important C drafts as ZIPs. Optional upstream websites and large compliance archives are not needed to learn.</p>
<h2>Before you begin</h2>
<p>Bring basic C: functions, loops, pointers, structs and compilation. No previous real-time operating system experience is required. All core browser lessons can be completed without hardware.</p>
<details id="c-preparation" class="answer"><summary>C diagnostic and local refresher (optional)</summary>
<p>This small complete example brings together the C ideas used in the first chapters. Read it and predict the printed values before revealing the answer; you do not need to compile it separately.</p>
<p id="c-preparation-scroll-hint" class="hint">Code keeps its original line breaks. Scroll sideways inside it if needed, or focus it and use the arrow keys.</p>
<pre class="source-excerpt" tabindex="0" aria-label="C preparation example" aria-describedby="c-preparation-scroll-hint"><code>#include &lt;stdio.h&gt;

typedef struct {{
    unsigned count;
    unsigned increment;
}} Counter;

static void add(Counter *c) {{
    c-&gt;count += c-&gt;increment;
}}

int main(void) {{
    Counter total = {{0, 2}};
    for (unsigned i = 0; i &lt; 3; ++i) {{
        add(&amp;total);
    }}
    printf("Count: %u\\n", total.count);
    return 0;
}}</code></pre>
<p>What value is printed? What does <code>&amp;total</code> pass to the function, and why does editing <code>c-&gt;count</code> change <code>total.count</code>?</p>
<details class="answer"><summary>Reveal diagnostic answer</summary><p>The function runs three times, each adding 2 (0 → 2 → 4 → 6), so the printed count is 6. <code>&amp;total</code> is the address of the original object; <code>c</code> is a pointer to it. The arrow accesses a field through that pointer, so it updates the original count rather than a copy.</p></details>
<h3>Terms to recognise in the lessons</h3>
<dl class="definitions"><dt>Function and argument</dt><dd>A named block of code, called with input values. A parameter is the name receiving an argument inside the function. <code>main</code> is the program entry point; <code>void</code> can mean no return value or no parameters.</dd><dt>Variable, integer and loop</dt><dd>A variable stores a value; <code>unsigned</code> represents non-negative integers with a limited range. The <code>for</code> loop starts with <code>i=0</code>, repeats while <code>i&lt;3</code> and increments after each pass. <code>if</code> runs a block only if its condition is true.</dd><dt>Struct and pointer</dt><dd>A struct collects named fields into one object. Access a field with <code>.</code> or, via a pointer, <code>-&gt;</code>. <code>&amp;</code> takes an object's address; <code>*</code> in a declaration denotes a pointer, and in an expression accesses the pointed-to object.</dd><dt>Array and lifetime</dt><dd>An array holds a numbered sequence of elements, indexed from zero. A local variable usually ceases to exist when its function returns; a pointer to it must not be used after that. An object declared at file scope exists for the program's lifetime.</dd><dt>Header, configuration and build</dt><dd><code>#include</code> brings in declarations so the compiler knows the APIs and types. <code>#define</code> substitutes its named value before compilation; many lesson experiments change one of these. The compiler translates C to instructions and the linker combines compiled code with required libraries or kernel objects.</dd><dt>Console and format</dt><dd><code>printf</code> formats output as text; <code>%u</code> prints an unsigned integer and <code>\\n</code> starts a new line. The Console displays the program's actual text output. Compiler diagnostics report problems in source or linking, not program output.</dd></dl>
<p>Use this refresher locally whenever needed. <a href="https://en.cppreference.com/w/c/language" data-online-only="true"><span>C language reference — optional (online only)</span></a>.</p></details></section>
<section class="path-section" aria-labelledby="path-heading"><h2 id="path-heading">Course path</h2><p class="hint">{len(chapters)} of 21 planned chapters included · {total} included lesson{"s" if total != 1 else ""} · {sum(item["minutes"] for chapter in chapters for item in chapter["lessons"])} min estimated. Only implemented lessons are listed; remaining chapters are planned.</p>
{''.join(groups)}
</section>
<section class="reading"><h2>Further planned work</h2><p>Planned later topics: communication and synchronisation, fault analysis, integrated projects, and deeper optional Pico 2 hardware activities. The optional browser-built Pico 2 UF2 firmware is available on the included lesson pages; physical testing remains separate from browser execution.</p><p>Explore the <a href="experiment/">runtime qualification experiment</a> for the current target's technical evidence and limits. See the <a href="course-inventory.json">generated lesson inventory</a> for included activities.</p></section>'''
    return page("Course", body, "")


def playground(lessons: list[dict], chapters: list[dict]) -> str:
    config = {"key": "playground", "scenarios": [lesson_item(item) for item in lessons] + EXPERIMENTS}
    body = f'''{course_row(chapters, "../", "Playground")}
<h1>FreeRTOS playground</h1><p class="intro">Choose a complete C starter and explore a change of your own. The same compiler, explicitly labelled execution modes and workbench are used in the lessons. Playground drafts are separate from lesson drafts. After saving the verified course with Offline, the playground works without a connection.</p>
{workbench_markup(config["scenarios"])}'''
    return page("Playground", body, "../", workbench=config)


def experiment(chapters: list[dict]) -> str:
    config = {"key": "experiment", "scenarios": EXPERIMENTS}
    body = f'''{course_row(chapters, "../", "Runtime qualification experiment")}
<h1>Run real FreeRTOS in your browser</h1>
<p class="intro">Edit a complete C program, compile it locally, and inspect events produced by the FreeRTOS kernel and your application.</p>
{workbench_markup(EXPERIMENTS, experiment=True)}
<details class="secondary"><summary>Optional corresponding source and build recipes</summary><p class="hint">Licence notices and build recipes are included in the offline copy; large source archives are online only. None is needed to run this experiment.</p>
<ul>
<li><a href="../sources/tcc-rv32-source.tar.gz">TinyCC source</a>, <a href="../sources/tcc-rv32-correctness.patch">patch</a>, <a href="../sources/build-rv32-compiler.sh">recipe</a>, <a href="../sources/COPYING-TCC">LGPL notice</a></li>
<li><a href="../sources/binutils-2.46.0.tar.xz">GNU linker source</a>, <a href="../sources/build-binutils.sh">recipe</a>, <a href="../sources/riscv64-linux-gnu-ld.js">original glue</a>, <a href="../sources/COPYING3">GPL notice</a></li>
<li><a href="../sources/FreeRTOS-Kernel-source.tar.gz">FreeRTOS Kernel source</a>, <a href="../sources/FreeRTOS-Kernel-LICENSE.md">MIT notice</a></li>
<li><a href="../sources/mini-rv32ima-source.tar.gz">CPU interpreter source</a>, <a href="../sources/mini-rv32ima-LICENSE">MIT notice</a></li>
<li><a href="../sources/lab-rv32-runtime-source.tar.gz">Lab integration source and build recipes</a></li>
</ul></details>'''
    return page("Runtime experiment", body, "../", stage="Feasibility experiment", workbench=config)


def generate(source: Path | None = None, revision: str | None = None) -> dict[str, str]:
    chapters = load_chapters()
    walkthroughs = load_kernel_walkthroughs(chapters, source, revision)
    lessons = [lesson for chapter in chapters for lesson in chapter["lessons"]]
    pages = {
        "index.html": landing(chapters, len(lessons)),
        "playground/index.html": playground(lessons, chapters),
        "experiment/index.html": experiment(chapters),
    }
    for index, lesson in enumerate(lessons):
        chapter = chapters[lesson["chapter"] - 1]
        pages[lesson["route"] + "index.html"] = lesson_page(chapter, lesson, lessons, index, chapters, walkthroughs)
    inventory = {
        "version": 1,
        "chapterCount": len(chapters),
        "lessonCount": len(lessons),
        "chapters": [
            {"chapter": chapter["chapter"], "title": chapter["title"], "lessons": [
                {key: lesson[key] for key in (
                    "id", "title", "minutes", "mode", "profiles", "prerequisites", "scenario", "source", "route", "events"
                )} | {key: lesson[key] for key in ("taskLabels", "comparisonKind") if key in lesson}
                for lesson in chapter["lessons"]
            ]}
            for chapter in chapters
        ]
    }
    pages["course-inventory.json"] = json.dumps(inventory, ensure_ascii=False, indent=2) + "\n"
    return pages


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="validate manifests and verify all generated pages are current")
    parser.add_argument("--kernel-source", type=Path, help="verify local walkthrough excerpts against the pinned kernel source tree")
    parser.add_argument("--kernel-revision", help="exact revision of the pinned exported source tree")
    args = parser.parse_args()
    try:
        pages = generate(args.kernel_source, args.kernel_revision)
        if args.check:
            for path, text in pages.items():
                need((SITE / path).is_file() and (SITE / path).read_text(encoding="utf-8") == text,
                     path, "generated file missing or stale; run generator")
            expected = {path for path in pages if path.startswith("chapters/")}
            actual = {str(path.relative_to(SITE)) for path in (SITE / "chapters").rglob("index.html")}
            need(actual == expected, "site/chapters", "unexpected generated lesson route")
        else:
            # This directory contains only generated lesson pages; removing
            # old routes prevents a deleted manifest from appearing published.
            if (SITE / "chapters").exists():
                shutil.rmtree(SITE / "chapters")
            for path, text in pages.items():
                target = SITE / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(text, encoding="utf-8")
        print(f"{'Validated' if args.check else 'Generated'} {len(pages) - 1} pages and course inventory.")
    except (OSError, ValueError) as exc:
        parser.exit(1, f"Course generation failed: {exc}\n")


if __name__ == "__main__":
    main()
