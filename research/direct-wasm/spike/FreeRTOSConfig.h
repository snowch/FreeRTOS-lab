#ifndef FREERTOS_CONFIG_H
#define FREERTOS_CONFIG_H
#define configUSE_PREEMPTION 1
#define configUSE_TIME_SLICING 1
#define configUSE_16_BIT_TICKS 0
#define configCPU_CLOCK_HZ 1000000
#define configTICK_RATE_HZ 1000
#define configMINIMAL_STACK_SIZE 8192
#define configMAX_PRIORITIES 8
#define configMAX_TASK_NAME_LEN 16
#define configTOTAL_HEAP_SIZE (512*1024)
#define configUSE_IDLE_HOOK 1
#define configUSE_TICK_HOOK 0
#define configUSE_MUTEXES 1
#define configUSE_COUNTING_SEMAPHORES 1
#define configUSE_TIMERS 0
#define configUSE_TRACE_FACILITY 1
#define configSUPPORT_DYNAMIC_ALLOCATION 1
#define configSUPPORT_STATIC_ALLOCATION 0
#define INCLUDE_vTaskDelay 1
#define INCLUDE_vTaskSuspend 1
#define INCLUDE_uxTaskPriorityGet 1
#define INCLUDE_xTaskGetCurrentTaskHandle 1
#define INCLUDE_xTaskGetSchedulerState 1
#define INCLUDE_xTaskDelayUntil 1
#define INCLUDE_vTaskDelete 1
#define configASSERT(x) do { if (!(x)) __builtin_trap(); } while (0)
void lab_switch_trace(void *task);
#define traceTASK_SWITCHED_IN() lab_switch_trace(pxCurrentTCB)
void lab_priority_trace(unsigned kind, void *task, unsigned priority);
#define traceTASK_PRIORITY_INHERIT(t,p) lab_priority_trace(3,(t),(p))
#define traceTASK_PRIORITY_DISINHERIT(t,p) lab_priority_trace(4,(t),(p))
#endif
