/* Only the application-facing TinyCC header needs these forwarding functions.
 * The fixed SDK, kernel and actual RP2350 port compile against unchanged
 * upstream headers using the pinned native GCC toolchain. */
#include "FreeRTOS.h"
#include "task.h"
#include <stddef.h>

_Static_assert(sizeof(StackType_t) == 4 && sizeof(BaseType_t) == 4 &&
               sizeof(UBaseType_t) == 4 && sizeof(TickType_t) == 4 &&
               portBYTE_ALIGNMENT == 16 && configNUMBER_OF_CORES == 1,
               "The app shim is limited to this RV32 ILP32 single-core ABI");
int lab_pico_port_in_isr(void) { return portCHECK_IF_IN_ISR(); }
void lab_pico_port_yield(void) { portYIELD(); }
uint32_t lab_pico_port_save_interrupts(void) { return portSET_INTERRUPT_MASK(); }
void lab_pico_port_restore_interrupts(uint32_t state) { portCLEAR_INTERRUPT_MASK(state); }
void lab_pico_port_disable_interrupts(void) { portDISABLE_INTERRUPTS(); }
void lab_pico_port_enable_interrupts(void) { portENABLE_INTERRUPTS(); }
void lab_pico_port_nop(void) { portNOP(); }
void lab_pico_port_memory_barrier(void) { portMEMORY_BARRIER(); }
unsigned lab_pico_port_clz(unsigned bits) { return (unsigned)__builtin_clz(bits); }
size_t lab_pico_tls_size(void) { return _tls_size(); }
