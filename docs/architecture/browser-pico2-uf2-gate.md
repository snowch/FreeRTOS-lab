# Browser-built Pico 2 UF2 qualification (#15)

The owner requested an optional no-install firmware path, including from an
Android phone. This follows the console-first course gate (#12). The relevant
reference is [Pico Embedded Lab at 3204390](https://github.com/snowch/pico-embedded-lab/tree/3204390144a83b2b142367d231aa943b90c448bf): its
separate physical-target build compiles editable C with the local WASM compiler,
links a pinned SDK relocatable with GNU ld and packages the actual board ELF as
UF2. Its browser emulator ELF is not a flash image.

## Target separation

- **Build & run:** actual FreeRTOS on the qualified virtual RV32 CPU (or a
  separate standalone conceptual program). This is the primary course path.
- **Build Pico 2 firmware:** a separate compile/link for physical RP2350 RISC-V,
  using the same edited C with the pinned Pico SDK startup, board adapter and
  actual RP2350 RISC-V community FreeRTOS port for kernel lessons. Model firmware
  must remain kernel-free. A UF2 is only a build candidate; no emulated output is
  represented as physical output.
- **Source project ZIP:** existing independently qualified native Arm Secure
  project remains an advanced alternative. Different cores, ports, SDK timers,
  clocks, and USB output transport make physical behavior a separate domain.

The RISC-V community port at the existing pin documents limitations, including
no Hazard3 IRQ preemption. This does not mean there is no FreeRTOS task
preemption; validate supported port behavior separately and do not assume
browser interrupt timing transfers to board hardware.

## Qualification contract

No remote C compiler, fixed prebuilt learner UF2 or emulator ELF conversion.
Compile current learner C in a disposable worker, hash-bind static inputs and
program/build identity, revoke stale firmware on source change or failure, and
validate real linked ELF/UF2 against independent native SDK builds and pinned
picotool conversion. Keep SDK, kernel/port, compiler, linker and converter
sources, licences and reproducible build recipes available. Require actual
starter and meaningful edited firmware for every published applicable activity,
mobile/desktop regression, independent exact-head review, CI and public proof.

If a USB-host-capable Android device mounts the Pico 2's BOOTSEL mass-storage
volume via a data-capable USB cable or OTG adapter, its file manager can copy a
downloaded UF2 to the volume. Browser code should download the verified file,
not assume it can mount or program a USB device directly. Board reset/USB serial
observation, transfer on a physical Android device, and physical firmware timing
remain **unverified** by build-only checks. The later [owner-reported
physical Lesson 1 run](pico2-lesson1-physical-validation.md) establishes
exact corrected RISC-V starter execution and USB serial output for one
reported Pico 2/Android combination, independently matched to the public
UF2 by SHA-256. A successful file copy alone is not evidence of program
behavior; the worker itself still cannot observe physical execution.

## Reproducible software evidence

See [native SDK preparation](pico2-rv32-native-preparation.md) for the pinned
RISC-V compiler, actual SDK/port object generation, restricted application
headers, native comparisons and source licence archives. Browser worker
builds use the current unchanged C source, renamed only through the `main`
entry-symbol compiler option for the board adapter. No emulator objects enter
the firmware link. The UI actually launches the verified worker Blob, resolves
only the same-origin project base, checks module/asset hashes, and verifies
current source/manifest/config/build/ELF/UF2 hashes before enabling downloads.

The qualification suite builds and downloads both starters and named edits
of all 11 current lesson routes (16 actual kernel builds, 6 model builds),
then independently compares all file-backed ELF bytes, boot metadata/ABI,
actual port/SDK symbols, and UF2 conversion (including the RP2350 E10
absolute block) against pinned native picotool. It separately builds the same
22 source variants with native GCC and the actual Pico SDK, checking their
source and board profile metadata. Different compilers/linkers may produce
different ELFs; picotool comparison for each exact ELF is byte-identical.

Source archives are available through the published Pico 2 firmware sources
and provenance link; the large GCC source archive is split into deterministic
parts with reassembly hashes. These are optional compliance downloads and
are never loaded as part of the learner's build.

## Console lesson startup policy

The current Pico 2 console lesson target (actual kernel or standalone
model, and the optional native Arm source project) waits for USB CDC DTR
before entering the learner program, without a timeout. The shared board
wrapper uses a raw SDK 20 ms poll, a short raw 50 ms post-connect settling
interval, and rechecks DTR before calling the unchanged learner entry.
The SDK built-in initialization wait is disabled and DTR is required.
This gate precedes scheduler start and model timing; it does not block
trace hooks, callbacks, tasks or interrupts and does not change browser
emulated execution. The manifest/profile policy token
`wait-for-usb-cdc-dtr` and artifact receipt bind the current release's
behavior. A terminal that never attaches leaves the board waiting; a
future headless hardware activity requires a separately qualified start
policy. Once the finite lesson begins, a disconnect does not restart or
replay its output. Reset without BOOTSEL and reconnect the serial terminal
to rerun.

This addresses the observed late terminal-attachment problem without
claiming reliable physical enumeration or capture: actual board behavior
still requires a physical run with the exact firmware. A successful UF2
build and the independent static ELF gate checks do not prove physical
timing or Android USB behavior. One [exact corrected starter physical
record](pico2-lesson1-physical-validation.md) is now available; new
generated receipts remain `Physical execution: Not verified`. Record
physical observations separately. A historical matching artifact does
not observe the learner's own hardware.

### Separate actual memory firmware profile

The board build manifest maps each canonical lesson scenario explicitly
to exactly one board profile, rather than selecting a generic target by
execution mode. Only the three named Chapter 15 actual memory lessons
map to `actual-memory`; all other actual lessons keep `actual` and
standalone conceptual models keep `model`. The profile is independent
of the browser emulator profile. Missing or mismatched mapping fails
closed in the builder and native source export.

Both actual board profiles retain single-core 100 Hz preemption/time
slicing, SDK-required software timer service priority 4/queue 8/stack
256, the audited RISC-V port repair, and the wait-for-USB-CDC-DTR
console start policy. The memory profile adds static allocation,
kernel-provided static idle/timer task memory, the required
application-defined returning malloc failure callback and task stack
watermark. The dynamic allocator still uses heap_4 with its 64 KiB pool.
The SDK port's memory-profile constructor uses the actual static event
group path. The same-source board kernel build is separate from
emulation; physical heap accounting, stack usage and scheduling
measurements are not inferred from a successful build.

The original and memory Arm project headers are selected independently
and their exact wrapper/common SHA256 values are recorded in the export
kit and native build receipt; the existing RISC-V board headers,
relocatables, startup/SDK sources and pinned port provenance are
disclosed by profile. Static/dynamic learner queue behavior is not
replaced by a synthetic board-side result. Build-only verification
checks independent native ELFs, the exact RP2350 UF2 bytes, repaired
port and console gate on actual memory builds, and static provider
symbols/storage. No physical execution is claimed.
