/* Single-core RV32IM functional CPU profile, not a physical board model. */
#include <stdint.h>
#include <stddef.h>
#define RAM_SIZE 1048576U
#define RAM_BASE 0x80000000U
#define MINI_RV32_RAM_SIZE RAM_SIZE
#define MINIRV32_IMPLEMENTATION
#define MAX_EVENTS 4096U
#define MAX_STDOUT 16384U
enum { MMIO_FAULT=2, EVENT_LIMIT=3, CSR_FAULT=4, GUEST_TRAP=5, STDOUT_LIMIT=6, SEAL_FAULT=7, MAIN_FAILURE=8, ASSERTION=99 };
static uint32_t logs[MAX_EVENTS][4];
static uint32_t nevent, ended, error;
static uint32_t steps_taken;
static uint8_t stdout_bytes[MAX_STDOUT];
static uint32_t stdout_count, stdout_truncated, sealed, seal_tick;
/* completion_reason: 0 neither, 1 actual terminal event, 2 main return. */
static uint32_t completion_reason, main_exit_code;

/* Convert the guest's memory representation explicitly, including unaligned
 * accesses: no type punning or undefined host pointer alignment. */
static uint32_t load_le32(const uint8_t *p) {
    return (uint32_t)p[0]|((uint32_t)p[1]<<8)|((uint32_t)p[2]<<16)|((uint32_t)p[3]<<24);
}
static uint16_t load_le16(const uint8_t *p) {
    return (uint16_t)(p[0]|((uint16_t)p[1]<<8));
}
static void store_le32(uint8_t *p,uint32_t x) {
    for(unsigned n=0;n<4;n++)p[n]=(uint8_t)(x>>(8*n));
}
static void store_le16(uint8_t *p,uint16_t x) {
    p[0]=(uint8_t)x;p[1]=(uint8_t)(x>>8);
}
#define MINIRV32_CUSTOM_MEMORY_BUS
#define MINIRV32_STORE4(ofs,val) store_le32(image+(ofs),(uint32_t)(val))
#define MINIRV32_STORE2(ofs,val) store_le16(image+(ofs),(uint16_t)(val))
#define MINIRV32_STORE1(ofs,val) image[(ofs)]=(uint8_t)(val)
#define MINIRV32_LOAD4(ofs) load_le32(image+(ofs))
#define MINIRV32_LOAD2(ofs) load_le16(image+(ofs))
#define MINIRV32_LOAD1(ofs) image[(ofs)]
#define MINIRV32_LOAD2_SIGNED(ofs) ((int16_t)MINIRV32_LOAD2(ofs))
#define MINIRV32_LOAD1_SIGNED(ofs) ((int8_t)MINIRV32_LOAD1(ofs))

#define MINIRV32_HANDLE_MEM_LOAD_CONTROL(addy,rval) do { \
    if(((ir>>12)&7U)!=2U) {error=MMIO_FAULT;break;} \
    switch (addy) { \
    case 0x1100bff8: rval=CSR(timerl);break; \
    case 0x1100bffc: rval=CSR(timerh);break; \
    case 0x11004000: rval=CSR(timermatchl);break; \
    case 0x11004004: rval=CSR(timermatchh);break; \
    default: error=MMIO_FAULT;break; \
    } \
} while (0)
#define MINIRV32_HANDLE_MEM_STORE_CONTROL(addy,val) do { \
    if(((ir>>12)&7U)!=2U) {error=MMIO_FAULT;break;} \
    switch(addy) { \
    case 0x11004000: CSR(timermatchl)=val;break; \
    case 0x11004004: CSR(timermatchh)=val;break; \
    case 0x10000000: { \
        uint32_t offset=(uint32_t)(val)-RAM_BASE; \
        if(offset>RAM_SIZE-16U || (offset&3U)) { error=MMIO_FAULT;break; } \
        uint32_t kind=MINIRV32_LOAD4(offset); \
        if(kind==90) { \
            if(sealed || MINIRV32_LOAD4(offset+4U)!=0 || MINIRV32_LOAD4(offset+12U)!=0) {error=SEAL_FAULT;break;} \
            sealed=1;seal_tick=MINIRV32_LOAD4(offset+8U); \
        } else if(sealed && kind==100) { \
            if(MINIRV32_LOAD4(offset+12U)!=seal_tick) {error=SEAL_FAULT;break;} \
        } else if(sealed && kind!=99) break; \
        if(nevent>=MAX_EVENTS) {error=EVENT_LIMIT;break;} \
        for(unsigned row=0;row<4;row++)logs[nevent][row]=MINIRV32_LOAD4(offset+row*4); \
        nevent++; \
        if(kind==99)error=ASSERTION; \
        if(kind==100){ended=1;completion_reason=1;} \
        break; \
    } \
    case 0x10000004: { \
        if((uint32_t)(val)>255U) {error=MMIO_FAULT;break;} \
        if(stdout_count>=MAX_STDOUT) {stdout_truncated=1;error=STDOUT_LIMIT;break;} \
        stdout_bytes[stdout_count++]=(uint8_t)(val); \
        break; \
    } \
    case 0x10000008: { \
        main_exit_code=(uint32_t)(val);completion_reason=2; \
        if(sealed)error=SEAL_FAULT; \
        else if(main_exit_code!=0)error=MAIN_FAILURE; \
        else ended=1; \
        break; \
    } \
    default: error=MMIO_FAULT;break; \
    } \
} while(0)
#define MINIRV32_OTHERCSR_READ(n,rval) do {if(n==0xf14)rval=0;else error=CSR_FAULT;} while(0)
#define MINIRV32_OTHERCSR_WRITE(n,val) do {if(n!=0xf14)error=CSR_FAULT;} while(0)
/* The only synchronous exception in this profile is M-mode ECALL (cause
 * 11, encoded internally by the emulator as cause+1). Other traps fail
 * explicitly rather than running unsupported exception behavior. */
#define MINIRV32_POSTEXEC(pc,ir,trap) do {if((trap)!=0U && (trap)!=12U)error=GUEST_TRAP;} while(0)
#include "mini-rv32ima.h"
static uint8_t ram[RAM_SIZE];
static struct MiniRV32IMAState cpu;
void *memory_ptr(void){return ram;}
void *events_ptr(void){return logs;}
unsigned events_count(void){return nevent;}
void *stdout_ptr(void){return stdout_bytes;}
unsigned stdout_size(void){return stdout_count;}
unsigned stdout_was_truncated(void){return stdout_truncated;}
unsigned emulator_completion_reason(void){return completion_reason;}
unsigned emulator_exit_code(void){return main_exit_code;}
unsigned emulator_error(void){return error;}
unsigned emulator_pc(void){return cpu.pc;}
unsigned emulator_mcause(void){return cpu.mcause;}
unsigned emulator_steps(void){return steps_taken;}
void emulator_init(void) {
    for(unsigned i=0;i<sizeof cpu;i++)((uint8_t*)&cpu)[i]=0;
    for(unsigned i=0;i<sizeof ram;i++)ram[i]=0;
    ended=error=nevent=steps_taken=0;
    stdout_count=stdout_truncated=sealed=seal_tick=completion_reason=main_exit_code=0;
    cpu.pc=RAM_BASE;
    cpu.extraflags=3; /* M-mode. */
}
/* One modeled timer increment per CPU step, including exception boundary
 * steps. We intentionally do not equate this domain with silicon cycles,
 * wall time, or measured microseconds. */
unsigned emulator_run(unsigned steps) {
    for (unsigned i=0;i<steps && !ended && !error;i++,steps_taken++)
        MiniRV32IMAStep(&cpu,ram,0,1,1);
    return error?2U:ended?1U:0U;
}
