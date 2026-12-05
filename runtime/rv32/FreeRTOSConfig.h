#ifndef FREERTOS_CONFIG_H
#define FREERTOS_CONFIG_H
#define configUSE_PREEMPTION 1
#define configUSE_TIME_SLICING 1
#define configCPU_CLOCK_HZ 1000000
#define configTICK_RATE_HZ 100
#define configMAX_PRIORITIES 5
#define configUSE_PORT_OPTIMISED_TASK_SELECTION 0
#define configMINIMAL_STACK_SIZE 256
#define configMAX_TASK_NAME_LEN 16
#define configUSE_16_BIT_TICKS 0
#define configIDLE_SHOULD_YIELD 1
#define configUSE_MUTEXES 1
#define configUSE_COUNTING_SEMAPHORES 1
#define configUSE_EVENT_GROUPS 1
#define configUSE_TASK_NOTIFICATIONS 1
#define configTASK_NOTIFICATION_ARRAY_ENTRIES 1
#define configSUPPORT_DYNAMIC_ALLOCATION 1
#define configTOTAL_HEAP_SIZE 65536
#define configUSE_TIMERS 0
#define configUSE_IDLE_HOOK 0
#define configUSE_TICK_HOOK 1
#define configMTIME_BASE_ADDRESS 0x1100bff8
#define configMTIMECMP_BASE_ADDRESS 0x11004000
#define INCLUDE_vTaskDelay 1
#define INCLUDE_xTaskDelayUntil 1
#define INCLUDE_vTaskSuspend 1
#define INCLUDE_vTaskDelete 1
#define INCLUDE_eTaskGetState 1
#define INCLUDE_xTaskGetIdleTaskHandle 1
#define INCLUDE_xTaskGetCurrentTaskHandle 1
#define INCLUDE_uxTaskPriorityGet 1
#define configISR_STACK_SIZE_WORDS 256
#ifndef __ASSEMBLER__
void lab_switch(const void *, unsigned, unsigned);
void lab_create(const void *, unsigned, unsigned);
void lab_delete(const void *, unsigned, unsigned);
void lab_assert(unsigned);
void lab_trace_seal(unsigned);
#define configASSERT(x) do { if (!(x)) lab_assert(__LINE__); } while (0)
#define traceTASK_SWITCHED_IN() lab_switch(pxCurrentTCB, xTickCount, pxCurrentTCB->uxPriority)
#define traceTASK_CREATE(tcb) lab_create((tcb), xTickCount, (tcb)->uxPriority)
#define traceTASK_DELETE(tcb) lab_delete((tcb), xTickCount, (tcb)->uxPriority)
#endif
#endif
