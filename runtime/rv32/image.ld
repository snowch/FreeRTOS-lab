OUTPUT_ARCH(riscv)
ENTRY(_start)
/* Describe the guest image sections without granting writable code flags.
 * The emulator still has flat RAM, not enforced page permissions. */
PHDRS {
  code PT_LOAD FLAGS(5); /* PF_R | PF_X */
  data PT_LOAD FLAGS(6); /* PF_R | PF_W */
}
SECTIONS {
  . = 0x80000000;
  .text : { *(.init) *(.text .text.*) } :code
  .rodata : { *(.rodata .rodata.* .srodata .srodata.*) } :code
  .data : { *(.sdata .sdata.* .data .data.*) } :data
  .bss : { *(.sbss .sbss.* .bss .bss.* COMMON) } :data
}
