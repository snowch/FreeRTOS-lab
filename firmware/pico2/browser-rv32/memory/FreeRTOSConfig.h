#ifndef LAB_PICO2_RV32_LESSON_CONFIG_H
#define LAB_PICO2_RV32_LESSON_CONFIG_H
/* Fixed actual RP2350 Hazard3 (RISC-V) board profile, not the emulator
 * and not the Arm Cortex-M33 native source-project profile. The SDK
 * community port reads the physical clock at scheduler startup. */
#define configCPU_CLOCK_HZ (lab_system_clock_hz())
#define configTICK_RATE_HZ 100
#define configNUMBER_OF_CORES 1
#define configUSE_PREEMPTION 1
#define configUSE_TIME_SLICING 1
#define configMAX_PRIORITIES 5
#define configMINIMAL_STACK_SIZE 256
#define configMAX_TASK_NAME_LEN 16
#define configTICK_TYPE_WIDTH_IN_BITS TICK_TYPE_WIDTH_32_BITS
#define configSUPPORT_DYNAMIC_ALLOCATION 1
#define configSUPPORT_STATIC_ALLOCATION 1
#define configKERNEL_PROVIDED_STATIC_MEMORY 1
#define configUSE_MALLOC_FAILED_HOOK 1
#define INCLUDE_uxTaskGetStackHighWaterMark 1
#define configTOTAL_HEAP_SIZE (64U * 1024U)
#define configUSE_IDLE_HOOK 0
#define configUSE_TICK_HOOK 1
#define configUSE_MUTEXES 1
#define configUSE_COUNTING_SEMAPHORES 1
#define configUSE_EVENT_GROUPS 1
#define configUSE_TASK_NOTIFICATIONS 1
#define configTASK_NOTIFICATION_ARRAY_ENTRIES 1
/* Pico SDK synchronization/time adapters require the timer service. */
#define configUSE_TIMERS 1
#define configTIMER_TASK_PRIORITY 4
#define configTIMER_QUEUE_LENGTH 8
#define configTIMER_TASK_STACK_DEPTH 256
#define INCLUDE_xTimerPendFunctionCall 1
#define configSUPPORT_PICO_SYNC_INTEROP 1
#define configSUPPORT_PICO_TIME_INTEROP 1
/* SDK 2.3.1 exposes picotls even when newlib is used. */
#define configUSE_PICOLIBC_TLS 1
#define configUSE_TICKLESS_IDLE 0
#define INCLUDE_vTaskDelay 1
#define INCLUDE_xTaskDelayUntil 1
#define INCLUDE_vTaskSuspend 1
#define INCLUDE_vTaskDelete 1
#define INCLUDE_eTaskGetState 1
#define INCLUDE_xTaskGetIdleTaskHandle 1
#define INCLUDE_xTaskGetCurrentTaskHandle 1
#define INCLUDE_uxTaskPriorityGet 1
#ifdef __cplusplus
extern "C" {
#endif
unsigned lab_system_clock_hz(void);
void lab_assert_failed(unsigned line);
void lab_switch(const void *, unsigned, unsigned);
void lab_create(const void *, unsigned, unsigned);
void lab_delete(const void *, unsigned, unsigned);
#ifdef __cplusplus
}
#endif
#define configASSERT(x) do { if (!(x)) lab_assert_failed(__LINE__); } while (0)
#define traceTASK_SWITCHED_IN() lab_switch(pxCurrentTCB, xTickCount, pxCurrentTCB->uxPriority)
#define traceTASK_CREATE(tcb) lab_create((tcb), xTickCount, (tcb)->uxPriority)
#define traceTASK_DELETE(tcb) lab_delete((tcb), xTickCount, (tcb)->uxPriority)
#endif
