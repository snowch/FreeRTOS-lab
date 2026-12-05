/* Single-core RV32IM functional CPU profile, not a physical board model. */
#include <stdint.h>
#include <stddef.h>
#define RAM_SIZE 1048576U
#define RAM_BASE 0x80000000U
#define MINI_RV32_RAM_SIZE RAM_SIZE
#define MINIRV32_IMPLEMENTATION
#define MAX_EVENTS 4096U
enum { MMIO_FAULT=2, EVENT_LIMIT=3, CSR_FAULT=4, GUEST_TRAP=5, ASSERTION=99 };
static uint32_t logs[MAX_EVENTS][4];
static uint32_t nevent, ended, error;
static uint32_t steps_taken;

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
        if(nevent>=MAX_EVENTS) {error=EVENT_LIMIT;break;} \
        for(unsigned row=0;row<4;row++)logs[nevent][row]=MINIRV32_LOAD4(offset+row*4); \
        uint32_t kind=logs[nevent++][0]; \
        if(kind==99)error=ASSERTION; \
        if(kind==100)ended=1; \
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
unsigned emulator_error(void){return error;}
unsigned emulator_pc(void){return cpu.pc;}
unsigned emulator_mcause(void){return cpu.mcause;}
unsigned emulator_steps(void){return steps_taken;}
void emulator_init(void) {
    for(unsigned i=0;i<sizeof cpu;i++)((uint8_t*)&cpu)[i]=0;
    for(unsigned i=0;i<sizeof ram;i++)ram[i]=0;
    ended=error=nevent=steps_taken=0;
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
