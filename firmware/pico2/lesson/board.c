/* Pico 2 USB console and bounded optional debugger trace. Neither program
 * output nor time is synthesized here. No printf is called in a trace hook
 * or tick ISR. Build-only; physical execution has not been verified. */
#include <stdint.h>
#include "pico/stdlib.h"
#include "pico/stdio_usb.h"
#include "pico/binary_info.h"
#include "hardware/clocks.h"
#include "hardware/sync.h"

#if PICO_STDIO_USB_CONNECTION_WITHOUT_DTR != 0 || PICO_STDIO_USB_CONNECT_WAIT_TIMEOUT_MS != 0
#error "Console lessons require CDC DTR and the board-owned start gate"
#endif

#ifdef LAB_ACTUAL
bi_decl(bi_program_description("FreeRTOS Lab actual single-core kernel lesson"));
#else
bi_decl(bi_program_description("FreeRTOS Lab standalone C conceptual model"));
#endif

#define TRACE_CAPACITY 4096u
struct lab_record { unsigned kind, id, a, b; };
/* Debugger-readable; no automatic dumping into the learner console. */
volatile struct lab_record lab_trace[TRACE_CAPACITY];
volatile unsigned lab_trace_count, lab_trace_dropped, lab_trace_sealed, lab_assert_line;
static unsigned lab_terminal;

#if defined(LAB_ACTUAL) && defined(__riscv)
/* The SDK preinit has established the interrupt state, but the pinned
 * community RISC-V port's later constructor allocates an event group with
 * the scheduler not started. Its critical section leaves MIE masked.
 * Capture only the SDK interrupt-enable state before the port constructor;
 * restore that exact state before USB setup, not a forced enable, and do
 * not alter FreeRTOS's pre-scheduler nesting or any other CSR fields. */
static uint32_t lab_initial_irq_state;
static void __attribute__((constructor(101))) lab_capture_initial_irq(void)
{
    lab_initial_irq_state = save_and_disable_interrupts();
    restore_interrupts(lab_initial_irq_state);
}
#endif

static void emit(unsigned kind, unsigned id, unsigned a, unsigned b)
{
    /* Single core. Preserve interrupt state when entered by either a task
       or an ISR, and do bounded work; do not allocate or touch USB here. */
    uint32_t irq = save_and_disable_interrupts();
    if (!lab_terminal && (!lab_trace_sealed || kind == 99 || kind == 100)) {
        if (lab_trace_count < TRACE_CAPACITY) {
            unsigned i = lab_trace_count++;
            lab_trace[i] = (struct lab_record){kind, id, a, b};
        } else {
            ++lab_trace_dropped;
        }
        if (kind == 90) lab_trace_sealed = 1;
        if (kind == 100 || kind == 99) lab_terminal = 1;
    }
    restore_interrupts(irq);
}

void lab_trace_seal(unsigned tick) { emit(90, 0, tick, 0); }

void lab_assert(unsigned line)
{
    lab_assert_line = line;
    emit(99, 0, line, 0);
    /* An assertion may occur in ISR or while USB locks are held. Do not
       attempt blocking output; inspect lab_assert_line using a debugger. */
    save_and_disable_interrupts();
    for (;;) tight_loop_contents();
}

void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b)
{
    if (kind == 1 || kind == 41 || kind == 42 || kind == 90) lab_assert(1002);
    emit(kind, id, a, b);
}

#ifdef LAB_ACTUAL
unsigned lab_system_clock_hz(void) { return clock_get_hz(clk_sys); }
void lab_assert_failed(unsigned line) { lab_assert(line); }
void lab_switch(const void *tcb, unsigned tick, unsigned priority)
{ emit(1, (unsigned)(uintptr_t)tcb, tick, priority); }
void lab_create(const void *tcb, unsigned tick, unsigned priority)
{ emit(42, (unsigned)(uintptr_t)tcb, tick, priority); }
void lab_delete(const void *tcb, unsigned tick, unsigned priority)
{ emit(41, (unsigned)(uintptr_t)tcb, tick, priority); }
#endif

int lesson_main(void);
int main(void)
{
#if defined(LAB_ACTUAL) && defined(__riscv)
    restore_interrupts(lab_initial_irq_state);
#endif
    stdio_init_all();
    /* Console-lesson start policy: wait indefinitely for a terminal
       asserting CDC DTR before starting the finite lesson. Keep this
       entirely before scheduler start/model timing; raw SDK waits do
       not depend on a running scheduler. A short post-attach settling
       interval follows the SDK's 50 ms guidance, then recheck DTR.
       A disconnected terminal returns to waiting; no timeout bypass.
       Future headless hardware activities need a separate start policy. */
    do {
        while (!stdio_usb_connected()) {
            busy_wait_ms(20);
        }
        busy_wait_ms(50);
    } while (!stdio_usb_connected());
    (void)lesson_main();
    /* Standalone model main returns. Keep USB alive afterwards. For an
       actual lesson the scheduler normally never returns to this wrapper. */
    stdio_flush();
    for (;;) tight_loop_contents();
}
