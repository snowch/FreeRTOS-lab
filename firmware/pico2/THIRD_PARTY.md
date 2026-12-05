# Pico 2 build candidate — third-party materials

Exact source/tool pins and SHA-256 receipts are in [pins.json](pins.json).

- [FreeRTOS Kernel V11.2.0](https://github.com/FreeRTOS/FreeRTOS-Kernel/tree/0adc196d4bd52a2d91102b525b0aafc1e14a2386) (MIT), linked kernel, queues, task and memory allocator sources.
- [FreeRTOS community RP2350 ARM NTZ port](https://github.com/FreeRTOS/FreeRTOS-Kernel-Community-Supported-Ports/tree/fa8a1ce2ef8b242eaf8fe0ea0915d94f88e4f3e8/GCC/RP2350_ARM_NTZ) (MIT and BSD-3-Clause notices in individual source files; port directory BSD-3-Clause licence). The alternate generic comparator uses the kernel's own `portable/GCC/ARM_CM33_NTZ/non_secure` sources. No upstream kernel or port sources are patched.
- [Pico SDK 2.3.1](https://github.com/raspberrypi/pico-sdk/tree/079c6f39023649b154152db30f1d781e884879bc) (BSD-3-Clause; its linked `pico_printf` component has a distinct Marco Paland MIT notice), [TinyUSB](https://github.com/hathach/tinyusb/tree/86ad6e56c1700e85f1c5678607a762cfe3aa2f47) (MIT), USB stdio and RP2350 board startup.
- [xPack GNU Arm Embedded GCC 14.2.1-1.1](https://github.com/xpack-dev-tools/arm-none-eabi-gcc-xpack/releases/tag/v14.2.1-1.1), build host compiler/linker and runtime components (GCC Runtime Library Exception, newlib 4.4.0 and their individual licence notices). Exact compiler distribution hash is verified before extraction.
- [Raspberry Pi Pico SDK tools v2.3.1-0](https://github.com/raspberrypi/pico-sdk-tools/releases/tag/v2.3.1-0), pinned host-only `picotool` packaging and independent metadata inspection; [picotool source v2.3.1](https://github.com/raspberrypi/picotool/tree/2.3.1).
- CMake 3.31.6 and Ninja 1.11.1.4 (host-only wheels verified by SHA-256; [CMake](https://pypi.org/project/cmake/3.31.6/), [Ninja](https://pypi.org/project/ninja/1.11.1.4/)).

The build procedure downloads upstream sources from fixed Git commits and host executables from fixed releases; it does not redistribute the host tools. Generated firmware packages include the linked-code licence notices from the exact input checkouts/toolchain, the original application sources/config/recipe inputs, and checksums. Exact pinned kernel/SDK/TinyUSB source archives (including component-level copyright notices) and the selected port sources accompany the binary artifacts. Follow the pinned upstream source links for complete third-party source and original file-level copyright notices.

The original candidate application and documentation are new material for FreeRTOS Lab. No new course licence is implied by third-party licences. The firmware has not been flashed or physically measured.
