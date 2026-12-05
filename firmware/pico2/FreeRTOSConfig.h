#ifndef LAB_PICO2_FREERTOS_CONFIG_H
#define LAB_PICO2_FREERTOS_CONFIG_H
/* Read the actual SDK system clock at scheduler startup. This header is also
 * included early by the SDK adapter, so it does not include SDK headers. */
#define configCPU_CLOCK_HZ (lab_system_clock_hz())
#define configTICK_RATE_HZ 1000
#define configNUMBER_OF_CORES 1
#define configUSE_PREEMPTION 1
#define configUSE_TIME_SLICING 1
#define configMAX_PRIORITIES 5
#define configMINIMAL_STACK_SIZE 256
#define configMAX_TASK_NAME_LEN 16
#define configTICK_TYPE_WIDTH_IN_BITS TICK_TYPE_WIDTH_32_BITS
#define configSUPPORT_DYNAMIC_ALLOCATION 1
#define configTOTAL_HEAP_SIZE (64U * 1024U)
#define configUSE_IDLE_HOOK 0
#define configUSE_TICK_HOOK 0
#define configUSE_MUTEXES 1
#define configUSE_COUNTING_SEMAPHORES 1
#define configUSE_EVENT_GROUPS 1
#define configUSE_TASK_NOTIFICATIONS 1
#define configTASK_NOTIFICATION_ARRAY_ENTRIES 1
/* Required by the RP2350 port's SDK synchronization adapter. */
#define configUSE_TIMERS 1
#define configTIMER_TASK_PRIORITY 4
#define configTIMER_QUEUE_LENGTH 8
#define configTIMER_TASK_STACK_DEPTH 256
#define INCLUDE_xTimerPendFunctionCall 1
/* Pico SDK 2.3.1 provides picotls compatibility even with this newlib toolchain. */
#define configUSE_PICOLIBC_TLS 1
#define configUSE_TICKLESS_IDLE 0
#define configENABLE_MPU 0
#define configENABLE_TRUSTZONE 0
#define configRUN_FREERTOS_SECURE_ONLY 1
#define configENABLE_FPU 1
/* Encoded ARM NVIC priority from the community port's documented profile. */
#define configMAX_SYSCALL_INTERRUPT_PRIORITY 16
#define INCLUDE_vTaskDelay 1
#define INCLUDE_xTaskDelayUntil 1
#define INCLUDE_vTaskSuspend 1
#ifdef LAB_GENERIC_PORT
#define configCHECK_HANDLER_INSTALLATION 1
#define SVC_Handler isr_svcall
#define PendSV_Handler isr_pendsv
#define SysTick_Handler isr_systick
#endif
#ifdef __cplusplus
extern "C" {
#endif
unsigned lab_system_clock_hz(void);
void lab_assert_failed(unsigned line);
#ifdef __cplusplus
}
#endif
#define configASSERT(x) do { if (!(x)) lab_assert_failed(__LINE__); } while (0)
#endif
