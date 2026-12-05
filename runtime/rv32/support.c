#include <stddef.h>
void * memset(void *s,int c,size_t n) { unsigned char *p=s; for(size_t i=0;i<n;i++)p[i]=(unsigned char)c; return s; }
void * memcpy(void *d,const void *s,size_t n) { unsigned char *p=d; const unsigned char *q=s;for(size_t i=0;i<n;i++)p[i]=q[i];return d; }
int memcmp(const void *a,const void *b,size_t n) { const unsigned char *p=a,*q=b;for(size_t i=0;i<n;i++)if(p[i]!=q[i])return p[i]-q[i];return 0; }
size_t strlen(const char *s){size_t n=0;while(s[n])n++;return n;}
char *strncpy(char*d,const char*s,size_t n){size_t i=0;for(;i<n&&s[i];i++)d[i]=s[i];for(;i<n;i++)d[i]=0;return d;}

/* Learner compiler's RV32 inline assembly does not support CSR mnemonics.
 * GCC built helpers contain the exact instructions used in the upstream port.
 * Kernel and port still compile with their original header. */
void lab_port_disable_interrupts(void){__asm volatile("csrc mstatus, 8" ::: "memory");}
void lab_port_enable_interrupts(void){__asm volatile("csrs mstatus, 8" ::: "memory");}
void lab_port_yield(void){__asm volatile("ecall" ::: "memory");}
void lab_port_nop(void){__asm volatile("nop");}
void lab_port_memory_barrier(void){__asm volatile("" ::: "memory");}
unsigned lab_read_mcause(void){unsigned result;__asm volatile("csrr %0, mcause":"=r"(result));return result;}

/* Marshal the event into a local buffer and commit one MMIO word. The host
 * reads the complete record at that instruction; preemption between fields
 * cannot interleave records from different tasks. */
static void lab_emit(unsigned kind, unsigned task, unsigned a, unsigned b) {
    volatile unsigned record[4] = {kind,task,a,b};
    *(volatile unsigned *)0x10000000 = (unsigned)record;
}

/* These hooks are part of the immutable runtime objects, not learner C. */
void lab_switch(const void *task,unsigned tick,unsigned priority) {
    lab_emit(1,(unsigned)task,tick,priority);
}
void lab_create(const void *task,unsigned tick,unsigned priority) {
    lab_emit(42,(unsigned)task,tick,priority);
}
void lab_delete(const void *task,unsigned tick,unsigned priority) {
    lab_emit(41,(unsigned)task,tick,priority);
}
void lab_assert(unsigned line) {
    lab_emit(99,0,line,0);
    for(;;) {}
}
/* The public helper reserves all immutable kernel hook record kinds. The guest
 * can still write arbitrary MMIO; trace metadata is not attestation. */
void lab_event(unsigned kind,unsigned task,unsigned a,unsigned b) {
    if(kind==1 || kind==41 || kind==42 || kind==90)lab_assert(1002);
    lab_emit(kind,task,a,b);
}
void freertos_risc_v_application_exception_handler(void) {lab_assert(1000);}
void freertos_risc_v_application_interrupt_handler(void) {lab_assert(1001);}

/* Seal capture, not execution or the underlying time source. */
void lab_trace_seal(unsigned tick) { lab_emit(90,0,tick,0); }
