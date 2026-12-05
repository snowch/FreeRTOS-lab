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
   conceptual animation. Current generated lessons use the qualified
   actual browser kernel; additional execution modes require separate
   implementation and validation.
3. Create original examples and prose, preserving upstream notices and
   citing exact upstream source for technical claims. New original-content
   licensing remains the owner's decision.
4. Test every actual starter, named exercise/edit and transfer variant;
   include independent unseen edits that change actual compiled results.
   Arrange independent technical, learner and QA review of the precise
   PR head, not a summary. Run the full fail-closed CI and verify actual
   public deployment before closing the batch.

## Canonical fields

Each manifest records sequential chapter number, title, original
provenance, and a nonempty ordered lessons array. Each lesson records
unique stable `id` (lowercase hyphenated slug), title, estimated minutes,
mode (`freertos-browser` initially), earlier prerequisite lesson IDs
(or `basic-c`), measurable objectives, context, definitions (term/meaning),
a complete relative .c source, unique scenario `chN-<id>`, supported
event convention, prediction, run, inspect, edit, interpretation,
exercise, hint, separate assessment prompt/answer and transfer.

Use context → necessary terms → predict → run → inspect actual named
evidence → edit a precise source location → rerun → interpret → transfer.
Do not ask learners to infer invisible data or edit read-only configuration.
Define each new term before relying on it. Keep the result UI and prose
in agreement; do not hardcode expected values in the result viewer.
Keep exercises open to exploration and place revealable explanations
apart from prediction prompts.

The current example profile uses the actual FreeRTOS V11.2.0 kernel and
upstream RISC-V port; the kernel configuration is visible but fixed.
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
tests/firmware/run.sh # optional candidate build; required in qualification CI
```

The runtime preparation script validates pins, builds generated assets
and corresponding-source archives, generates canonical HTML/inventory,
and checks local routes/assets/anchors. The browser suite covers the
original qualification experiment plus the current course, source edits
and real event invariants. `BASE_URL=https://snowch.github.io/FreeRTOS-lab/`
runs the same browser assertions on the public project subpath.
Public CI verifies the exact published commit in `build-info.json`.

Each new batch extends these tests rather than replacing or weakening
existing assertions. Content-mode counts in the generated inventory
must reflect implemented lessons, not empty placeholders. Physical
hardware must be explicitly optional and unverified until actual
measurement records are supplied.
