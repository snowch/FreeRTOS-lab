.section .init,"ax"
.global _start
_start:
    li sp,0x800ff000
    la t0,freertos_risc_v_trap_handler
    csrw mtvec,t0
    call main
    /* A returned main is not proof that the scheduler ran. */
    li t0,0x10000008
    sw a0,0(t0)
1: j 1b
