#ifndef LAB_PICO2_LESSON_CONFIG_H
#define LAB_PICO2_LESSON_CONFIG_H
#include "../../FreeRTOSConfig.h"
#define configSUPPORT_STATIC_ALLOCATION 1
#define configKERNEL_PROVIDED_STATIC_MEMORY 1
#define configUSE_MALLOC_FAILED_HOOK 1
#define INCLUDE_uxTaskGetStackHighWaterMark 1

/* Match the browser's nominal 100 Hz tick and single-core scheduling policy.
 * Unlike the browser port, the SDK adapter needs the timer service task. */
#undef configTICK_RATE_HZ
#define configTICK_RATE_HZ 100
#undef configUSE_TICK_HOOK
#define configUSE_TICK_HOOK 1
#define INCLUDE_vTaskDelete 1
#define INCLUDE_eTaskGetState 1
#define INCLUDE_xTaskGetIdleTaskHandle 1
#define INCLUDE_xTaskGetCurrentTaskHandle 1
#define INCLUDE_uxTaskPriorityGet 1
#ifdef __cplusplus
extern "C" {
#endif
void lab_switch(const void *, unsigned, unsigned);
void lab_create(const void *, unsigned, unsigned);
void lab_delete(const void *, unsigned, unsigned);
#ifdef __cplusplus
}
#endif
#define traceTASK_SWITCHED_IN() lab_switch(pxCurrentTCB, xTickCount, pxCurrentTCB->uxPriority)
#define traceTASK_CREATE(tcb) lab_create((tcb), xTickCount, (tcb)->uxPriority)
#define traceTASK_DELETE(tcb) lab_delete((tcb), xTickCount, (tcb)->uxPriority)
#endif
