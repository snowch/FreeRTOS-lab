# Browser Pico 2 physical-target firmware builder

`uf2.js` is the unmodified original runtime integration module from [RISC-V
Assembly Lab at `8e2877d5c5b91df478caf90541fe6faf018663e1`](https://github.com/snowch/riscv-assembly-lab/blob/8e2877d5c5b91df478caf90541fe6faf018663e1/site/pico2/uf2.js)
(SHA-256 `b65bbe5e35fb4a4366024aaa67e36690b883ce072061785271a13a2e88a80554`).
Its explicit MIT scope covers original runtime integration code; the complete
original licence is in `uf2.LICENSE.txt`. No course prose or artwork is reused.

The board build uses actual TinyCC RV32 WASM and GNU WASM ld on exact learner
C. It links separately prepared Pico SDK/startup and, in the actual profile,
RP2350-compatible FreeRTOS objects. The emulator ELF and timing evidence are
unrelated to board firmware. The converter packages ELF physical load bytes,
not virtual RAM addresses. It includes the RP2350 E10 absolute family block.
Hardware transfer/execution and timing are **not verified** by a build.
