# Optional Pico 2 build — physical execution unverified

This source project builds the **exact C program in lesson.c** for a non-wireless Raspberry Pi Pico 2 (RP2350, single Arm Cortex-M33 core, Secure profile). The browser workbench needs no board. This local cross-build is not a board test; no physical execution or measurement has been verified.

- **actual:** linked FreeRTOS V11.2.0 and RP2350 Arm community port, nominal 100 Hz tick. SDK USB serial integration requires the software timer service task, unlike the browser. The processor, interrupt handling and I/O differ from RV32 emulation; exact timing/output is not guaranteed.
- **actual-memory:** separate fixed kernel configuration for the three Chapter 15 actual memory lessons; static and dynamic allocation, required returning malloc-failure hook, stack high-water API. It retains the SDK timer service and does not promise the browser heap or stack numbers.
- **model:** standalone C using logical slots, no FreeRTOS kernel or scheduler; executing it on a physical board would still be a conceptual model, not a hardware timing experiment.

## Build on x86_64 Linux

Extract the ZIP. Enter its directory in a terminal. You need Bash, Git, curl, GNU coreutils, tar, Python 3 and pip; network access to fetch the pinned build inputs (~300 MB on first build). No board, sudo or global SDK install is needed.

```sh
bash build.sh
(cd build && sha256sum -c SHA256SUMS)
```

Change lesson.c and rebuild in a fresh output directory, e.g.:

```sh
bash build.sh .pico2-cache build-edited
```

The selected profile is recorded in profile.txt: actual (standard kernel), actual-memory (the three Chapter 15 actual memory lessons), or model (kernel-free concept model). Keep that profile when rebuilding your draft. The memory profile uses separate fixed headers, static and dynamic allocation, a required learner-defined returning malloc-failure hook and the stack high-water API; both actual profiles keep the SDK timer service. The manifest records the exact Arm configuration header hashes, including its common included header. Arm and browser-built RISC-V firmware use their own fixed configurations; neither proves physical memory availability or timing. The resulting build/pico2_lesson.uf2 is checked against its real Cortex-M33 ELF load bytes. The manifest records the exact source hash, dependency pins and build metadata; source.zip contains the actual source project that was compiled. The optional kernel trace helper stores up to 4096 records in memory for debugging, without USB I/O in hooks or tick ISRs. The console is **only the C program's output**. It reports bounded observations after sealing the capture, not live serial latency. A debugger can inspect lab_trace, lab_trace_count, lab_trace_dropped, lab_trace_sealed and lab_assert_line; assertion halts may leave no serial output. Unlike the browser host's capture validator, this board adapter is only a bounded recording aid: it does not validate the completion horizon or reject duplicate seal requests. It ignores subsequent ordinary records after the first seal (including later seal requests), ignores all records after a terminal event, and increments lab_trace_dropped for records that exceed capacity. No debugger trace has been collected on physical hardware.

## Optional hardware attempt (not tested)

No external wiring is required. Only flash if you can replace the board's existing firmware/data. Hold BOOTSEL when connecting a Pico 2 over a data-capable USB cable; copy the UF2 to its exposed boot volume. The BOOTSEL storage volume normally disappears when the firmware starts. Open the new application USB CDC serial device (not the boot storage device) in a local terminal; grant USB permission if requested and enable DTR if configurable. 115200 is a conventional terminal setting; USB is not a physical UART at that baud. The board waits for CDC attachment (DTR asserted) **without a timeout**, before entering the program and before any lesson scheduler or model timing. It polls using raw SDK busy waits, gives the host a short 50 ms settling interval after attachment and rechecks DTR. This is not a guarantee against host buffering or lost output. Without an attached terminal the board may wait indefinitely; this is the current console-lesson policy, not a headless deployment policy. A future hardware-only activity requires a separately qualified start policy. Keep the terminal connected for the finite report. Disconnecting during the run or reconnecting afterwards does not replay past output. To rerun, reset or unplug/reconnect the board without holding BOOTSEL and open the serial port again. If CDC is absent or connected but blank, record that distinction and the firmware identity. Learn from the observed output, not from an assumed match with the browser.

Record board revision, OS, firmware/source hashes, raw serial logs and date; note any differences/errors. USB buffering, attachment and printing can change timing, and serial arrival time is not a scheduler/interrupt latency measurement. Recover using BOOTSEL. Physical execution remains **UNVERIFIED** until tested and recorded.
