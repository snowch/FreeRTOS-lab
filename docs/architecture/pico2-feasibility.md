# Pico 2 build feasibility (#5)

**Scope:** optional independent hardware build preparation; does not advance the browser runtime or complete a chapter. Physical execution and measurement remain unverified.

The browser target's RV32 emulator is deliberately different from this real RP2350 Arm target; these two domains must not share inferred timing claims. Browser examples may eventually share portable application logic and API usage with a narrow board adapter.

## Alternatives investigated

- The kernel's pinned V11.2.0 [generic GCC ARM_CM33_NTZ](https://github.com/FreeRTOS/FreeRTOS-Kernel/tree/0adc196d4bd52a2d91102b525b0aafc1e14a2386/portable/GCC/ARM_CM33_NTZ/non_secure) is available and compiles with the Pico SDK for a single secure Cortex-M33. Direct mappings to the SDK `isr_svcall`, `isr_pendsv`, `isr_systick` are verified from actual linked vector-table words. This generic target does not install the community SDK RTOS synchronization adapter, so arbitrary multi-task use of SDK synchronization/stdio primitives is not assumed correct.
- The separate [community RP2350_ARM_NTZ](https://github.com/FreeRTOS/FreeRTOS-Kernel-Community-Supported-Ports/tree/fa8a1ce2ef8b242eaf8fe0ea0915d94f88e4f3e8/GCC/RP2350_ARM_NTZ) supports Pico SDK integration, configurable one or two kernel cores and dynamically installed handlers. Pin the inspected source including the August/September 2025 context/exception-frame fixes. Its own README documents single privilege level in the secure state, untested tickless idle and no MPU or TrustZone split; it identifies encoded syscall priority 16 as the tested setting. This profile deliberately sets `configNUMBER_OF_CORES=1`, no application core-1 launch, `configRUN_FREERTOS_SECURE_ONLY=1`, `configENABLE_MPU=0`, `configENABLE_TRUSTZONE=0` and `configENABLE_FPU=1`.

Select the community port as the **board-build candidate** because of its SDK synchronization/time adapter, not because SMP was demonstrated. Both alternatives are compiled as separate build profiles to preserve evidence. The community integration needs software timers and `INCLUDE_xTimerPendFunctionCall=1` for its event-group/SDK synchronization path; omitting these produced a real compile error in the spike. The Pico SDK 2.3.1 `picotls.h` explicitly supports task-local runtime TLS using `configUSE_PICOLIBC_TLS=1` even with this newlib toolchain. The actual system clock accessor is a declaration in the visible config (rather than recursively including SDK hardware headers inside the adapter's early config import).

Exact pins follow [Pico Embedded Lab 3204390](https://github.com/snowch/pico-embedded-lab/tree/3204390144a83b2b142367d231aa943b90c448bf) conventions: SDK 2.3.1, TinyUSB submodule, xPack Arm GNU GCC 14.2.1-1.1, picotool 2.3.1-0, plus pinned CMake/Ninja wheels. See [pins.json](../../firmware/pico2/pins.json). Host tools are never browser assets and the board port is not the browser target.

## Evidence and acceptance

In an initial Linux x86_64 spike, both actual SDK+FreeRTOS builds linked ELF, map and UF2 with no connected board. Independent `arm-none-eabi-readelf` confirmed ELF32 ARMv8-M.mainline/Thumb, `nm` confirmed actual task/queue/scheduler/port symbols, and `picotool info -a` confirmed RP2350, ARM Secure family `rp2350-arm-s`, `pico2`, SDK 2.3.1, USB stdin/stdout. These commands are automated in [tests/firmware/run.sh](../../tests/firmware/run.sh) and [verify_artifacts.py](../../tests/firmware/verify_artifacts.py).

The reproducible candidate procedure compiles original two-task queue/LED/USB code, then a source-value edit under the selected port and independently confirms the changed constant in the actual ELF, validates every file-backed ELF PT_LOAD byte against the Arm Secure UF2 blocks (separate from picotool conversion), and checks changed UF2 bytes. It also compiles the generic vector-table comparator. Artifact hashes, exact input pins, size, source and licensing notices accompany each build. No board attached; no fabricated serial traces, LED behaviour, physical timing or stack high-water observation.

One complete x86_64 Linux candidate run produced all three artifacts, with actual ELF value checks and distinct UF2 bytes for the edit. Selected profile: text 43,408 B, bss 70,600 B, UF2 79,360 B; comparator text 40,580 B, bss 68,532 B, UF2 73,728 B. The UF2 build-date metadata was fixed via the SDK commit's `SOURCE_DATE_EPOCH`: Sep 4 2026; this is not the observation or flash date. A repeat of the three builds in different build directories reproduced the respective UF2 hashes. ELF debug paths and linker maps are not claimed identical. Full exact-build file receipts are generated in each artifact manifest; no generated binaries are committed.

See [hardware activity and validation instructions](../../firmware/pico2/README.md).

| Candidate profile | Native compile/link | ELF/map/UF2 target check | Physical execute / timing |
| --- | --- | --- | --- |
| Community RP2350 ARM single core, baseline | Built by test | Verified by test | **NOT TESTED / NOT MEASURED** |
| Community RP2350 ARM single core, edit | Built by test | Actual edited constant verified | **NOT TESTED / NOT MEASURED** |
| Generic kernel ARM_CM33_NTZ | Built by test | Direct vectors checked | **NOT TESTED / NOT MEASURED** |
| RP2350 RISC-V, SMP, tickless, MPU, TrustZone split | Not selected | Not qualified | **NOT TESTED / NOT MEASURED** |

Before using these board builds in actual lessons: independently review exact source and firmware CI, hand the reproducible validation checklist to a physical Pico 2 tester if available, keep learner hardware activities optional, and introduce explicit measured time/uncertainty metadata. Do not infer interrupt latency from USB serial or emulator ticks.
