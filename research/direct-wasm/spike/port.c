#include "FreeRTOS.h"
#include "task.h"
#include "lab.h"

/*
 * The first member of the pinned kernel's TCB is pxTopOfStack.
 * We use that field to point to a context record in the real task's stack
 * allocation, containing both the shadow C stack and Asyncify stack.
 * vTaskSwitchContext(), not the JS host, chooses which task runs next.
 */
typedef struct { uint32_t sp, buf, entry, arg, generation; } Context;
typedef struct { Context *context; } TCBPrefix;
static unsigned mask, nesting, yield_pending, started, in_isr, generation;
static uint32_t boot_buf[8192];
static uint32_t interrupt_due;
static void (*interrupt_handler)(void);
__attribute__((import_module("env"), import_name("lab_swap"))) void lab_swap(Context *, Context *, uint32_t);
__attribute__((import_module("env"), import_name("lab_event"))) void lab_event(uint32_t, uint32_t, uint32_t, uint32_t);
__attribute__((import_module("env"), import_name("lab_halt"))) void lab_halt(void);
static Context *current(void) { return ((TCBPrefix *) xTaskGetCurrentTaskHandle())->context; }
StackType_t *pxPortInitialiseStack(StackType_t *top, StackType_t *bottom, TaskFunction_t entry, void *arg) {
    uintptr_t lo = ((uintptr_t)bottom + 15) & ~(uintptr_t)15;
    uintptr_t hi = (uintptr_t)top & ~(uintptr_t)15;
    configASSERT(hi>lo && hi-lo>=8192);
    Context *c = (Context *)lo;
    uint32_t *buf = (uint32_t *)(lo+sizeof(Context));
    buf[0] = (uint32_t)(uintptr_t)(buf+2);
    buf[1] = (uint32_t)((lo+hi)/2);
    c->sp = hi; c->buf = (uint32_t)(uintptr_t)buf;
    c->entry = (uint32_t)(uintptr_t)entry; c->arg = (uint32_t)(uintptr_t)arg;
    c->generation = ++generation;
    return (StackType_t *)c;
}
__attribute__((export_name("task_entry"))) void task_entry(Context *c) {
    ((TaskFunction_t)(uintptr_t)c->entry)((void *)(uintptr_t)c->arg);
    __builtin_trap(); // a FreeRTOS task must not return
}
BaseType_t xPortStartScheduler(void) {
    mask=0; nesting=0; started=1;
    boot_buf[0]=(uint32_t)(uintptr_t)(boot_buf+2);
    boot_buf[1]=(uint32_t)(uintptr_t)(boot_buf+8192);
    lab_swap(0,current(),(uint32_t)(uintptr_t)boot_buf);
    // This boot context is never resumed.
    __builtin_trap();
    return pdFALSE;
}
void vPortEndScheduler(void) { lab_halt(); }
static void swap_if_pending(void) {
    if(mask || nesting || in_isr || !started || !yield_pending) return;
    yield_pending=0;
    Context *prev=current();
    vTaskSwitchContext();
    Context *next=current();
    if(prev!=next) lab_swap(prev,next,prev->buf);
}
void vPortYield(void) { yield_pending=1; swap_if_pending(); }
void vPortEnterCritical(void) { configASSERT(!in_isr); mask=1; ++nesting; }
void vPortExitCritical(void) { configASSERT(nesting); if(!--nesting){mask=0;swap_if_pending();} }
void vPortDisableInterrupts(void) { mask=1; }
void vPortEnableInterrupts(void) { mask=0;swap_if_pending(); }
UBaseType_t xPortSetInterruptMask(void) { unsigned m=mask;mask=1;return m; }
void vPortRestoreInterruptMask(UBaseType_t old) { mask=old; }

/* Simulated timer IRQ at idle or an explicit safe boundary, never arbitrary instructions. */
void lab_set_interrupt(uint32_t tick, void (*handler)(void)) {
    configASSERT(!started && tick>0 && handler);
    interrupt_due=tick;
    interrupt_handler=handler;
}
void lab_tick(void) {
    configASSERT(started && !mask && !nesting && !in_isr);
    in_isr=1; mask=1;
    if(xTaskIncrementTick()) yield_pending=1;
    uint32_t tick=xTaskGetTickCountFromISR();
    if(interrupt_handler && tick==interrupt_due){
        void (*handler)(void)=interrupt_handler;
        interrupt_handler=0;
        lab_event(5,tick,0,0);
        handler();
        lab_event(6,tick,0,0);
    }
    mask=0; in_isr=0;
    if(tick>=24) lab_halt();
    swap_if_pending();
}
void vApplicationIdleHook(void) { lab_tick(); }
void lab_switch_trace(void *task) {
    lab_event(0, xTaskGetTickCount(), (uint32_t)(uintptr_t)task, uxTaskPriorityGet(NULL));
}
void lab_priority_trace(unsigned kind,void *task,unsigned priority) {
    lab_event(kind,xTaskGetTickCount(),(uint32_t)(uintptr_t)task,priority);
}
void lab_value(uint32_t kind,uint32_t value) {
    configASSERT(!in_isr && kind>=100);
    lab_event(kind,xTaskGetTickCount(),(uint32_t)(uintptr_t)xTaskGetCurrentTaskHandle(),value);
}
