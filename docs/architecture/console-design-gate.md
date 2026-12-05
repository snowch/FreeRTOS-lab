# Console-first, portable learner experience (#12)

Owner-approved design gate before additional chapters. Reference:
[snowch/cuda-python-lab at ff5fdab](https://github.com/snowch/cuda-python-lab/tree/ff5fdab3916e18cf379e71f1fc8e6927a9acd97a),
its [contributor instructions](https://github.com/snowch/cuda-python-lab/blob/ff5fdab3916e18cf379e71f1fc8e6927a9acd97a/AGENTS.md)
and [shared course design guide](https://github.com/snowch/cuda-python-lab/blob/ff5fdab3916e18cf379e71f1fc8e6927a9acd97a/docs/course-design-guide.md).
The corresponding CUDA Console displays actual program output, distinct from optional
compiled-code or analytical inspection. Adopt the course-family hierarchy and controls,
not CUDA-specific runner behavior or unlicensed assets.

## Evidence contract

- Editable, complete C source → actual local WASM compiler/linker → either the
  pinned actual FreeRTOS kernel on the emulated RV32 profile, or the independently
  labelled standalone C teaching model. No remote compile or prerecorded output.
- The primary Console displays bytes actually emitted by the executed C program,
  using an explicitly qualified freestanding subset of standard C stdio.
  Compiler/linker diagnostics, failure diagnosis, and optional trace instrumentation
  are distinct. Never create Console text from expected results or trace rows.
- Lesson source prints its own observations. Where timing is the subject, record
  observations in a bounded capture, seal that capture before printing, and
  print in task context rather than an interrupt. The output operation is not
  a timing measurement. Inspection tools remain available for actual kernel
  hooks, state samples and transparent derived calculations.
- Concept-model output describes logical slots, not actual FreeRTOS ticks.
  Browser timing and physical Pico 2 timing are different domains.
- An optional Pico 2 project export is a genuinely separate host build/flashing
  route using the current edited program, pinned RP2350 Arm port/SDK and
  explicit support code. Board USB serial output is real program output;
  actual hardware behavior remains unverified unless a physical test is recorded.
  Concept-model board projects remain explicitly conceptual/no kernel.

## UI adoption

Follow the reference's compact labelled browser controls (Code runner, Theme,
truthful status), inline course contents and location/progress, one prominent
Run action and nearby Console, editor tools for source/reset/config/export,
independent optional inspection. Use responsive layouts, 48px control targets,
keyboard and touch navigation, visible focus, both themes and reduced motion.
Never imply a resident ready runtime when the worker is disposable, or an offline
copy/download capability that has not been qualified. Opening settings must not
run code or alter learner work. A board export is visibly distinct from browser Run.

This is a design and qualification gate, not a claim that all hosted C or all
board peripherals are supported. Review actual source/output parity and the
deployed site before moving to subsequent chapters.
