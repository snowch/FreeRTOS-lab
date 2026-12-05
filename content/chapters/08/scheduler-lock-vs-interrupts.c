#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

/* 0 scheduler suspended, 1 critical, 2 neither */
#define PROTECTION_MODE 0
#define WORK_ITERATIONS 3000
#define RELEASE_TICKS 1
#define CAPTURE_TICKS 20
#define HOOK_LIMIT 10000

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

/* Single writer: the tick hook. The selected single-core RV32 task reads
   naturally aligned unsigned samples; this is not a general atomic API. */
static volatile unsigned hook_calls;
static unsigned before_tick, after_tick, hook_before, hook_after, high_tick;
static volatile unsigned low_done, high_done;

void vApplicationTickHook(void)
{
    if (hook_calls < HOOK_LIMIT) ++hook_calls;
}

static void low(void *parameter)
{
    (void)parameter;
    before_tick = xTaskGetTickCount();
    lab_event(91, 1, before_tick, 1);

    if (PROTECTION_MODE == 0) vTaskSuspendAll();
    else if (PROTECTION_MODE == 1) taskENTER_CRITICAL();

    hook_before = hook_calls;
    lab_event(92, 1, 1, hook_before);
    /* A deliberately stretched diagnostic window. No waiting on tick changes,
       no ordinary FreeRTOS calls, no I/O while the region is held. */
    volatile unsigned work = 0;
    for (unsigned i = 0; i < WORK_ITERATIONS; ++i) work = work + 1;
    hook_after = hook_calls;
    lab_event(92, 1, 2, hook_after);

    if (PROTECTION_MODE == 0) (void)xTaskResumeAll();
    else if (PROTECTION_MODE == 1) taskEXIT_CRITICAL();

    /* High may run before the release operation returns to Low. */
    after_tick = xTaskGetTickCount();
    lab_event(91, 1, after_tick, 2);
    low_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void high(void *parameter)
{
    (void)parameter;
    vTaskDelay(RELEASE_TICKS);
    high_tick = xTaskGetTickCount();
    lab_event(91, 2, high_tick, 3);
    high_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void reporter(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    vTaskDelay(CAPTURE_TICKS);
    configASSERT(low_done && high_done);
    configASSERT(hook_before <= hook_after && hook_after < HOOK_LIMIT);
    unsigned delta = hook_after - hook_before;
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    const char *mode = PROTECTION_MODE == 0 ? "scheduler suspended" :
                       PROTECTION_MODE == 1 ? "critical region" : "neither";
    printf("Mode: %s; local work iterations: %u\n", mode, (unsigned)WORK_ITERATIONS);
    printf("Low: outside before tick %u; outside after tick %u\n", before_tick, after_tick);
    printf("Tick hook inside entry: %u; inside before exit: %u; delta: %u\n",
           hook_before, hook_after, delta);
    printf("High checkpoint tick: %u\n", high_tick);
    if (delta == 0) {
        puts("No hook calls observed between the samples.");
        puts("A zero delta alone does not establish a timer boundary occurred.");
    } else {
        puts("Hook activity observed between the samples.");
    }
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, 2, delta, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(PROTECTION_MODE >= 0 && PROTECTION_MODE <= 2);
    configASSERT(WORK_ITERATIONS >= 10 && WORK_ITERATIONS <= 6000);
    configASSERT(RELEASE_TICKS >= 1 && RELEASE_TICKS <= 4);
    configASSERT(CAPTURE_TICKS == 20 && HOOK_LIMIT == 10000);
    TaskHandle_t low_handle, high_handle, reporter_handle;
    configASSERT(xTaskCreate(low, "Low", 256, NULL, 2, &low_handle) == pdPASS);
    configASSERT(xTaskCreate(high, "High", 256, NULL, 3, &high_handle) == pdPASS);
    configASSERT(xTaskCreate(reporter, "Reporter", 256, NULL, 4, &reporter_handle) == pdPASS);
    lab_event(40, (unsigned)low_handle, 1, 0);
    lab_event(40, (unsigned)high_handle, 2, 0);
    lab_event(40, (unsigned)reporter_handle, 3, 0);
    lab_event(93, 0, WORK_ITERATIONS, PROTECTION_MODE);
    lab_event(94, 0, RELEASE_TICKS, CAPTURE_TICKS);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}
