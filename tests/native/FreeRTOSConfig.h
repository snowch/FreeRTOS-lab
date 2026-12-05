#ifndef LAB_NATIVE_FREERTOS_CONFIG_H
#define LAB_NATIVE_FREERTOS_CONFIG_H
#include <stdlib.h>
#ifndef configUSE_PREEMPTION
#define configUSE_PREEMPTION 1
#endif
#define configUSE_IDLE_HOOK 0
#ifndef configUSE_TICK_HOOK
#define configUSE_TICK_HOOK 0
#endif
#ifndef configUSE_TIME_SLICING
#define configUSE_TIME_SLICING 1
#endif
#ifndef configTICK_RATE_HZ
#define configTICK_RATE_HZ 100
#endif
#define configMAX_PRIORITIES 5
#define configMINIMAL_STACK_SIZE 2048
#define configMAX_TASK_NAME_LEN 16
#define configTICK_TYPE_WIDTH_IN_BITS TICK_TYPE_WIDTH_64_BITS
#define configSUPPORT_DYNAMIC_ALLOCATION 1
#define configTOTAL_HEAP_SIZE (256 * 1024)
#define configUSE_MUTEXES 1
#define configUSE_COUNTING_SEMAPHORES 1
#define configUSE_EVENT_GROUPS 1
#define configTASK_NOTIFICATION_ARRAY_ENTRIES 1
#define configUSE_TASK_NOTIFICATIONS 1
#define INCLUDE_vTaskDelay 1
#define INCLUDE_xTaskDelayUntil 1
#define INCLUDE_vTaskSuspend 1
#define INCLUDE_vTaskDelete 1
#define INCLUDE_eTaskGetState 1
#define INCLUDE_xTaskGetIdleTaskHandle 1
#define INCLUDE_xTaskGetCurrentTaskHandle 1
#define INCLUDE_uxTaskPriorityGet 1
#ifdef LAB_NATIVE_LIFECYCLE_TRACE
void lab_native_created(const void *task);
void lab_native_deleted(const void *task);
void lab_native_switched(const void *task);
#define traceTASK_CREATE(task) lab_native_created(task)
#define traceTASK_DELETE(task) lab_native_deleted(task)
#define traceTASK_SWITCHED_IN() lab_native_switched(pxCurrentTCB)
#endif
#define configASSERT(x) do { if (!(x)) abort(); } while (0)
#endif
