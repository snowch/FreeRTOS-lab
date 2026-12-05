# Ch15 memory capability prequalification (private candidate)

This investigation is based on main `fbba993` and the pinned FreeRTOS
V11.2.0 kernel revision `0adc196d4bd52a2d91102b525b0aafc1e14a2386`.
It qualifies an **emulated RV32 execution candidate**, not a published
profile, a completed chapter, or an RP2350/physical measurement.

## Configuration boundary

Proposed fixed actual profile `freertos-memory-100hz`: keep the baseline
single-core preemptive, time-slicing, 100 Hz, timers-disabled configuration
and its 65,536-byte heap_4 pool. Keep dynamic allocation enabled. Add
exactly:

- `configSUPPORT_STATIC_ALLOCATION=1`
- `configKERNEL_PROVIDED_STATIC_MEMORY=1`
- `configUSE_MALLOC_FAILED_HOOK=1`
- `INCLUDE_uxTaskGetStackHighWaterMark=1`

Kernel-provided static idle-task storage is required when both static and
dynamic creation are enabled; it changes the runtime object layout and
baseline heap accounting. The malloc-failed callback is supplied by each
actual probe (bounded count, returns; no allocation or console). Do not
assume prior lessons supply this callback. A separate fixed configuration
and separately compiled kernel/port objects preserve the existing default,
scheduling and timer profiles. The private allowlist binds only
`memory_probe`; no public lesson, playground option or deployment uses
this profile yet.

Config SHA256:
`eca78d6899040cda44cf1da3658a721a52b53cfdefc2cfd8fca8bb7b66677ef5`.
The private preparation helper compiles the pinned actual kernel sources
and RV32 GCC port from a clean Git archive with pinned Debian native
RV32 GCC 14.2/binutils packages checked by SHA256. Browser experiments
compile learner-like C with the existing WASM C compiler/linker and
execute the actual resulting kernel-linked ELF in the existing WASM CPU
emulator. The private generated worker differs only in profile
allowlist/metadata validation; no execution results are replaced.

## Reproduced actual observations

12 distinct source receipts and 12 distinct genuine browser ELF identities
passed; compilation rejected a wrong scenario/profile assignment and a
missing required malloc-failure hook. All runs check actual console,
bounded terminal and event records. An independent cross-check compiled
the **exact** receipt C with pinned native RV32 GCC/ld, linked the same
actual kernel objects and executed the resulting ELFs in the same
emulator using a separate ELF loader. All 12 passed. The non-stack console
measurements matched byte-for-byte; compiled frame-dependent stack values
were intentionally not required to match.

### Static and dynamic queue

The fixture uses actual queue creation, send, receive and deletion. Three
copied `Reading` values sum to 306 in each variant, no malloc-failure
callback. The two storage approaches use the same copied-item semantics,
not pointer ownership transfer. File-scope static aligned control storage
and payload array live throughout the queue lifetime.

| Queue mode / depth | Pool free before | Free after create | Free after delete | Minimum-ever after delete |
|---|---:|---:|---:|---:|
| Dynamic / 4 | 63,328 | 63,200 | 63,328 | 63,200 |
| Static / 4 | 63,328 | 63,328 | 63,328 | 63,328 |
| Dynamic / 6 | 63,328 | 63,184 | 63,328 | 63,184 |
| Static / 6 | 63,328 | 63,328 | 63,328 | 63,328 |

Actual RV32 item sizeof is 8, `StaticQueue_t` sizeof is 72, payload is
32 or 48 bytes respectively. Static does not mean zero memory; pool-free
metrics exclude file-scope storage. The dynamic 128/144-byte charges are
observed under this exact configuration and include allocator metadata
and alignment, not an assumed universal overhead. Minimum-ever does not
reset on deallocation. Do not compare with 65,536 as immediately usable
bytes or total device RAM.

### Bounded heap failure and recovery

These actual `pvPortMalloc` allocations check NULL before touching memory,
write/read deterministic endpoints of each owned block, free each
success once, and verify free bytes restore. Maximum 12 attempts and
block size 4,096–16,384 bytes keep this fixture bounded inside the
selected guest pool. Neither exhaustion nor failure refers to browser host
memory. Returning hook records failures only; it is not permission to
continue after a NULL check is omitted.

| Request bytes | Successful / attempted | Actual NULL / hook delta | Observed minimum free | Checksum |
|---|---:|---|---:|---:|
| 8,192 | 7 / 8 | 1 / 1 | 5,872 | 63 |
| 16,384 | 3 / 4 | 1 / 1 | 14,128 | 15 |
| 4,096 | 12 / 12 | 0 / 0 (attempt guard) | 13,984 | 168 |

All start/restore at 63,328 free bytes; successful subsequent 1,024-byte
recovery allocation produces endpoint checksum 36 and restores free
again. Actual `vPortGetHeapStats` largest-free-block observations agree
with available-byte bounds; these are not a dump of every heap block.
A guard stopping without NULL is **not** an allocation failure. Native
host C fragmentation model remains a separate planned kernel-free
conceptual model, never a kernel heap map.

### Safe stack watermark

A higher-priority observer samples `uxTaskGetStackHighWaterMark` for a
valid blocked task before and after that task executes a deterministic
nested local-array fill/read. The worker remains alive/blocked. Every run
has the known-safe requested stack size, uses actual volatile writes and
checks the resulting checksum. This measures scanned fill-pattern words,
not current free bytes or all future worst-case stack usage. For this
RV32 profile `sizeof(StackType_t)` is 4 bytes: 512 words = 2,048 bytes,
384 words = 1,536. The observer has its own separate stack.

| Requested words | Local words | Checksum | Browser before → after (words) | Independent GCC before → after |
|---:|---:|---:|---:|---:|
| 512 | 16 | 136 | 457 → 457 | 449 → 449 |
| 512 | 32 | 528 | 457 → 453 | 433 → 433 |
| 512 | 64 | 2080 | 457 → 421 | 465 → 436 |
| 384 | 16 | 136 | 329 → 329 | 321 → 321 |
| 384 | 64 | 2080 | 329 → 293 | 337 → 308 |

For either known-safe requested size, 64 words rather than 16 produced
less final headroom under both compiled variants. Startup/context work
may already have reached a deeper level than a later small array.
Even observed final headroom is not globally monotone in source local
array size across separate builds (e.g. native GCC 32 versus 64).
Do not claim exact predictable deltas, compare numeric host or board
watermarks, reduce the stack until overflow, or choose production stack
size from one observation. All measured after samples were >200 words;
probes guard the requested bounds 384–512 and local counts 16–64,
but the measured cases above alone are qualified. Overflow checking,
ISR stack, other tasks, middleware and worst-case/error paths remain
separate concerns.

### Independent native host kernel reference

Four POSIX-port combinations check actual copied queue payload,
dynamic/static heap delta and restoration, bounded real NULL/callback,
owned-block recovery, minimum-ever and actual heap stats using the pinned
kernel and host configuration. This separate reference uses a 256 KiB
native FreeRTOS heap, not browser or board RAM. Its atomic host-only
counter does not establish browser C11 atomics support. No numeric host
stack-watermark assertion is made.

## Reproduction

Run from the repo root with an already generated **pre-memory** base site
and its clean verified read-only browser build cache (usual existing
runtime preparation tooling). The probe scripts require Bash,
Python 3, Node/Playwright Chromium, Debian package extraction tools,
and the native GCC package's normal host prerequisites. Do not publish
the generated private site or copy its manifest onto a release.

```sh
bash tests/runtime-probes/ch15/prepare.sh BASE_SITE VERIFIED_BROWSER_CACHE /tmp/ch15-private
python3 -m http.server 8391 --bind 127.0.0.1 --directory /tmp/ch15-private/site
# In another shell, from the same repository:
PROBE_SOURCE_EVIDENCE=/tmp/ch15-receipts node tests/runtime-probes/ch15/run.mjs http://127.0.0.1:8391/
bash tests/runtime-probes/ch15/run-gcc.sh /tmp/ch15-private /tmp/ch15-receipts /tmp/ch15-native-rv32
bash tests/native/run.sh VERIFIED_BROWSER_CACHE/kernel
```

The receipts directory should be fresh. If Chromium is installed outside
Playwright's standard location, set `PLAYWRIGHT_EXECUTABLE`. Stop the
local HTTP server after tests. A true closure audit for the published
release is not covered by this local fixture.

## Remaining integration gates

After Ch14 is published and any board startup fix is settled, integrate
the separate configuration in the actual profile registry, runtime and
source preparation, browser worker allowlist, learner configuration
display, release graph validator and offline manifest/test matrices;
preserve prior profile bytes/semantics. Bind exact profile IDs and
digests only to the intended actual lesson routes. Develop and test the
four original authored lessons; observations must decode actual complete
records and not represent malformed/partial records as success.

Board profile must be qualified independently: pinned native Pico SDK
ABI/port, static allocation and any SDK FreeRTOS interop, idle memory
provider, malloc hook policy for old and new lessons, watermark units,
source export, browser UF2 and independent native/same-source build
checks. Changes to shared config require regression of all affected
prior builds. This private investigation does not alter or qualify the
board configuration or prove USB, boot, physical timing, RAM, stack,
or any other hardware behavior.

Pinned local kernel source references: `queue.c` (static/dynamic creation,
copy and delete), `portable/MemMang/heap_4.c` (allocation, free, counters
and heap stats), `tasks.c` (stack fill/scan and high-water API). No
external reference or source download is required for a future student's
chapter exercises.

### Production-profile regression entry point

For a generated site that already includes the memory profile, the
preparation helper uses an independent compile-and-compare path instead
of rewriting a worker or manifest:
`bash tests/runtime-probes/ch15/run-production.sh SITE VERIFIED_BROWSER_CACHE`.
The canonical production worker and assets remain unchanged; a temporary
loopback server exercises the actual worker and verifies exact source
and build receipts. Native GCC/ld independently compiles those exact
receipts and runs them on the same selected CPU emulator. This explicit
runtime gate is part of the static-browser CI job. Hardware and whole
offline course tests remain separate.
