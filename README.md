# FreeRTOS Lab

An original browser-first course in development, using the actual FreeRTOS kernel and an optional Raspberry Pi Pico 2 hardware track.

**Status:** architecture feasibility investigation. There are no published or qualified chapters yet. See [epic #1](https://github.com/snowch/FreeRTOS-lab/issues/1) and [runtime qualification #2](https://github.com/snowch/FreeRTOS-lab/issues/2). The native reference test is an independent Linux/POSIX check, not a browser course or hardware measurement.

- [Reference lab findings and staged curriculum plan](docs/architecture/reference-and-delivery-plan.md)
- [Native test, reproducibility and limitations](docs/architecture/native-reference.md)

From the repository root, run native reference tests on x86_64 Linux with Git, GCC, Bash and GNU coreutils. Internet access is needed to fetch the pinned kernel, or pass a pristine pinned checkout path as an argument:

```sh
tests/native/run.sh
```

Original course licence is not yet selected. The test fetches an unmodified MIT-licensed upstream FreeRTOS Kernel at a fixed revision and preserves its notices in the separate checkout.
