/* Minimal standalone RV32 startup; no FreeRTOS port or timer setup. */
.section .init,"ax"
.global _start
_start:
    li sp,0x800ff000
    la t0, unexpected_trap
    csrw mtvec,t0
    call main
    /* A complete teaching capture emits kind 100 before returning. */
    li a0,1003
    call lab_assert
1:  j 1b
.align 2
unexpected_trap:
    li a0,1000
    call lab_assert
2:  j 2b
