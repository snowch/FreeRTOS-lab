.section .init,"ax"
.global _start
_start:
    li sp,0x800ff000
    la t0,freertos_risc_v_trap_handler
    csrw mtvec,t0
    call main
1: j 1b
