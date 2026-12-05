# Goal-first course design and verified offline release (#21)

Owner feedback: the mobile lesson had long definitions and a large runtime
card before the editable program. The requested reference is [RISC-V Assembly
Lab at 7d37a649](https://github.com/snowch/riscv-assembly-lab/tree/7d37a649050dccc1137e1aee9ab65e41cb883d43),
including its [offline/update design](https://github.com/snowch/riscv-assembly-lab/blob/7d37a649050dccc1137e1aee9ab65e41cb883d43/docs/offline-update-design.md).
The live reference at 390 CSS pixels shows the lesson's goal, starter
instruction and editable code near the top of the first viewport, without a
wall of prerequisite prose. Follow the course-family palette, licensed IBM
Plex typography and compact labelled header controls, not unrelated
architecture-specific calculators or register UI.

## Learning progression and visual gate

Each canonical lesson has a concise original goal and initial action based
on the real starter. Introduce the essential terms in that immediate context;
retain complete background, objectives, definitions, prediction, instructions,
edits, observations, exercises, answers, transfer and provenance in the
shared lesson structure and deliberate disclosures. Keep source, Run and
actual C Console together. Avoid a prominent repeated mode card; identify
actual FreeRTOS vs standalone model compactly, with read-only setup and
limitations available. Optional trace and physical UF2 remain separate.
Check actual phone-sized layouts in both themes—not only page overflow.

## Offline evidence gate

The Offline header action is explicit consent to save the complete *learning
runtime*: all canonical pages, playground/qualification, fonts, source bundles,
actual WASM compiler/linker/emulator, every qualified fixed profile and SDK
board-build assets. It is not a promise to cache external sites or the large
optional corresponding-source compliance archives; label these links/scope and
size. Keep downloadable source/provenance online and verify exact publication.
Do not silently download the compiler or whole course on first reading.

Use immutable release-specific asset URLs and a validated byte/SHA manifest,
with previous release assets retained for old online tabs. A scoped service
worker stores only verified explicit saves, promotes a complete active release
last, preserves previous complete content through partial updates, and maps
logical directory navigation to the active saved HTML only when offline.
Immutable URLs and manifest/source/config checks prevent mixed releases in
actual C and firmware builds. Status must distinguish current, saved, partial,
corrupt, unavailable and newer versions. User-directed update/reload must not
force other tabs to reload or erase learner drafts, completion or preferences.
Cancel and repair preserve independently verified progress where possible;
remove only this lab's offline caches. Browser storage can be evicted.

Test a fresh offline tab at an unvisited lesson, edits to actual kernel and
standalone model C, selected alternate configuration, real Pico 2 UF2 build
and exact download, cache tamper/repair, cancellation/update and two tabs with
independent drafts. Offline readiness follows genuine network-denied browser
execution, not a simulated output or inferred download percentage. Physical
Android USB transfer/serial/board measurements remain unverified.
