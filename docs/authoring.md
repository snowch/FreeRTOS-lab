# Author and verify an original lesson

The course is generated from canonical `content/chapters/NN/manifest.json`
files and their complete C programs. Do not edit generated HTML under
`site/`. One shared workbench, actual browser compiler/linker/worker and
evidence viewer serve lessons, the independent playground and the
qualification experiment. Do not create a duplicate runner for a chapter.

## Start a small batch

1. Link a scoped issue to epic #1, identify prerequisite lesson IDs, APIs
   and execution modes, and state measurable evidence and edit variants.
2. Consult the [supported profile](architecture/scope-matrix.md) before
   using an API. An unqualified feature must be explicitly model-only or
   deferred; do not fake a trace or turn an actual execution failure into a
   conceptual animation. Actual-kernel lessons use the qualified browser
   profile; concept activities use a separately qualified standalone C
   model profile. Additional modes require separate validation.
3. Create original examples and prose, preserving upstream notices and
   citing exact upstream source for technical claims. New original-content
   licensing remains the owner's decision.
4. Test every actual starter, named exercise/edit and transfer variant;
   include independent unseen edits that change actual compiled results.
   Arrange independent technical, learner and QA review of the precise
   PR head, not a summary. Run the full fail-closed CI and verify actual
   public deployment before closing the batch.

## Console-first design gate

Follow the [shared course-family design decision](architecture/console-design-gate.md)
for each new lesson. The learner must have a complete editable C program and
one primary browser Build & run action. Display the program's own emitted bytes
in the primary Console; do not derive that text from trace events, model
expectations or hard-coded JavaScript. Compiler diagnostics and optional
trace/timeline analysis are distinct from output. Explain any restricted C
library capabilities before relying on them.

- Plan meaningful, bounded output that reports the actual observed values.
  Timing-sensitive activities collect observations before printing, end the
  measured trace window explicitly, and never print from interrupt context.
- In the lesson, name the exact Console evidence to inspect and ask learners
  to predict a concrete change, edit source and compare the new output. Use
  optional timeline/state views for observations the console cannot express
  clearly; label what is sampled, derived or modeled.
- Keep the canonical learner program portable to the optional Pico 2 kit.
  Use standard C output and qualified support interfaces, not emulator-only
  I/O addresses in learner code. Build both the starter and a meaningful
  edit of each applicable program for the pinned board profile and validate
  the resulting firmware artefacts. The browser board-target UF2 is a separate
  WASM C build and SDK link; verify exact downloaded UF2 against its own
  ELF with pinned native picotool and retain a native board comparator.
  Never convert the emulator ELF or require the learner to install an SDK.
  A firmware build is not a physical measurement.
- Review the desktop and mobile browser controls against the reference
  guide; verify draft restoration, execution mode/status, keyboard access,
  both themes, and readable Console output. No new workbench per lesson.

## Canonical fields

Each manifest records sequential chapter number, title, original
provenance, and a nonempty ordered lessons array. Each lesson records
unique stable `id` (lowercase hyphenated slug), title, estimated minutes,
mode (`freertos-browser` or `concept-model`), optional qualified `profiles` list of immutable browser build profile IDs (default first), earlier prerequisite lesson IDs
(or `basic-c`), measurable objectives, context, definitions (term/meaning),
a concise original `goal` and `firstRun` lead (essential term plus actual starter observation; keep mobile first viewport focused on code), a complete relative .c source, unique scenario `chN-<id>`, supported
event convention, optional application task-label map, prediction, run, inspect, edit, interpretation,
exercise, hint, separate assessment prompt/answer and transfer.

Use context → necessary terms → predict → run → inspect actual named
evidence → edit a precise source location → rerun → interpret → transfer.
Do not ask learners to infer invisible data or edit read-only configuration.
Define each new term before relying on it. Keep the result UI and prose
in agreement; do not hardcode expected values in the result viewer.
Keep exercises open to exploration and place revealable explanations
apart from prediction prompts.

The browser example profiles use the actual FreeRTOS V11.2.0 kernel and
upstream RISC-V port. Kernel configuration is visible and read-only; lessons
can allow a small qualified selection of separately compiled fixed profiles.
Default 100 Hz preemptive+slicing, no-slicing 100 Hz, cooperative 100 Hz, and
preemptive+slicing 200 Hz are separate browser build identities. Include
all allowed profile contrasts in the lesson tests. The physical-board UF2
and advanced Arm source export use their fixed board profile, not the
selected emulated profile. Same source does not imply identical config,
clock, scheduler/interrupt timing or physical output.
The generator assigns routes `chapters/NN/<id>/`, and the asset generator
includes complete learner C at `/<scenario>.c` in the verified source
bundle. Distinct scenarios can intentionally share an original C starter
while retaining separate draft and build identities. See Chapter 1 for
the canonical conventions.

## Build and review

From the repository root:

```sh
npm ci
bash tools/prepare-browser-runtime.sh
python3 tools/generate-course.py --check
python3 tools/check-site.py
npx playwright install chromium
node tests/browser/spike.mjs
tests/native/run.sh
tests/firmware/run.sh # qualification candidate
tests/firmware/run-lessons.sh /path/to/cache /path/to/fresh-output # same-source lesson matrix
```

The runtime preparation script validates pins, builds generated assets
and corresponding-source archives, generates canonical HTML/inventory,
and checks local routes/assets/anchors. The browser suite covers the
original qualification experiment plus the current course, source edits,
actual stdout and real event invariants. The firmware suite checks exact
starter and named edited source in the board build matrix. `BASE_URL=https://snowch.github.io/FreeRTOS-lab/`
runs the same browser assertions on the public project subpath.
Public CI verifies the exact published commit in `build-info.json`.

Each new batch extends these tests rather than replacing or weakening
existing assertions. Content-mode counts in the generated inventory
must reflect implemented lessons, not empty placeholders. Physical
hardware must be explicitly optional and unverified until actual
measurement records are supplied.


## Choose an execution mode deliberately

- **`freertos-browser`**: compile learner C and link the actual pinned
  FreeRTOS kernel and upstream emulated RISC-V port. Observations may
  include real immutable kernel hooks and explicit application checkpoints.
  The kernel timer and emulated CPU-step domains are not physical timings.
  State snapshots such as `eTaskGetState` report a particular query, not
  all transitions between observations. A task handle identifies a task
  lifetime, not a permanent ID that may be queried after deletion; show
  deletion versus unmeasured idle memory reclamation separately.
- **`concept-model`**: compile an original complete freestanding C model
  with the minimal standalone guest support, **without FreeRTOS kernel
  objects**. Its source explicitly advances logical model slots and
  defines input, scheduler and service assumptions. Model slots are not
  emulator instructions, kernel ticks, browser elapsed time or board
  measurements. Do not label model checkpoints as kernel events or
  claim an actual RTOS API was called. Compare independently computed
  model invariants with actual browser-compiled outcomes.

The registered scenario determines its qualified execution profile.
Do not silently change mode on a failed build. Profile, exact config,
source bundle and scenario are part of the current build identity.
When adding a mode, qualify actual compiler/link/runtime behavior and
preserve both original mode labels and previous lesson regression tests.

## Context and data-exchange evidence

Show actual C continuation and sampled state, not invented register values or
continuous Ready/Blocked states. Tie architecture-specific diagrams to exact
pinned source and execution mode. In queue lessons, distinguish a recorded API
attempt, return value, payload and occupancy sample; concurrent samples after
an API return are not an atomic snapshot of hidden queue contents. Read a
received or peeked payload only after successful return. For pointer queues,
use bounded static ownership and explicit transfer/return, never dangling or
unowned pointers. Seal captures before reporting, and display incomplete or
inconsistent records as such; don't derive successful metrics from missing
or reordered events.

## Goal-first and offline release acceptance

Follow the [RISC-V-style design gate](architecture/offline-style-gate.md).
Keep the visible goal and first run action concise; do not delete complete
context, definitions, prediction, inspection or transfer. New lesson links,
assets and source bundles must appear in the generated immutable learner
release. Test actual code execution and current-source Pico 2 UF2 while the
browser network is denied after explicit Offline save. Offline readiness
means a fully verified learning release; optional large corresponding-source
archives and external websites are clearly online-only. Profile changes and
updates may never silently overwrite a draft or open another version's assets.

## Self-contained learner content

After one verified Offline save, every published lesson and its assessment,
including a route never previously opened, must be readable and runnable
without any network, external toolchain or account. Include necessary
prerequisite guidance and explanations in the course, not external web pages.
Use chapter provenance for optional upstream web references; the generator
rejects external URLs in required learner text. This rule does not restrict
source-code comments or licence notices. If learners must inspect a particular
upstream code path, include the necessary exact pinned excerpts locally
with path, revision, line ranges and licence/copyright. Follow the Chapter 6
walkthrough example, with a build-time source comparison. Upstream links are
supplemental only.

Keep physical hardware and its local serial terminal optional; the cached
Pico 2 browser UF2 builder needs no native SDK/compiler or connection. The
advanced native Arm source ZIP can be exported offline, but its separate
first-time host build may need network dependencies. Validate starter and
meaningful named edits through the all-route offline CI matrix, including
firmware and any selectable profiles.


The shared editor supports explicit local UTF-8 C file import (not project
archive import). File bytes are bounded at the existing 65,536-byte source
limit, including any BOM; strict UTF-8 decoding removes one leading BOM
and normalizes CRLF/CR to LF, as required by the textarea. Learners see the
exact resulting text and confirm replacement; identity hashes apply to
that actual editor text. Cancel/invalid/stale reads preserve current
draft/results, and an accepted replacement uses the ordinary edit path.
Do not add automatic source replacement or execute an imported file.
