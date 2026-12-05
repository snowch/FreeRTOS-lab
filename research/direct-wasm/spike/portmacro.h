#ifndef PORTMACRO_H
#define PORTMACRO_H
#include <stdint.h>
typedef uint32_t StackType_t;
typedef int32_t BaseType_t;
typedef uint32_t UBaseType_t;
typedef uint32_t TickType_t;
#define portSTACK_GROWTH -1
#define portBYTE_ALIGNMENT 8
#define portMAX_DELAY UINT32_MAX
#define portTICK_TYPE_IS_ATOMIC 1
#define portHAS_STACK_OVERFLOW_CHECKING 1
#define portTICK_PERIOD_MS (1000/configTICK_RATE_HZ)
void vPortYield(void);
void vPortEnterCritical(void);
void vPortExitCritical(void);
void vPortDisableInterrupts(void);
void vPortEnableInterrupts(void);
UBaseType_t xPortSetInterruptMask(void);
void vPortRestoreInterruptMask(UBaseType_t old);
#define portYIELD() vPortYield()
#define portYIELD_FROM_ISR(x) do { if(x) vPortYield(); } while(0)
#define portENTER_CRITICAL() vPortEnterCritical()
#define portEXIT_CRITICAL() vPortExitCritical()
#define portDISABLE_INTERRUPTS() vPortDisableInterrupts()
#define portENABLE_INTERRUPTS() vPortEnableInterrupts()
#define portSET_INTERRUPT_MASK_FROM_ISR() xPortSetInterruptMask()
#define portCLEAR_INTERRUPT_MASK_FROM_ISR(old) vPortRestoreInterruptMask(old)
#define portTASK_FUNCTION_PROTO(fn,arg) void fn(void *arg)
#define portTASK_FUNCTION(fn,arg) void fn(void *arg)
#endif
