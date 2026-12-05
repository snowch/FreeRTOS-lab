/* Independent actual pinned FreeRTOS POSIX reference. Host tick scheduling
 * gives partial-order and API invariants, not an emulated/physical time oracle. */
#include "FreeRTOS.h"
#include "task.h"
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>

#ifndef B_PRIORITY
#define B_PRIORITY 1
#endif
static atomic_uint checkpoint_count, checkpoints[2], low_done, high_done;
static atomic_uint high_saw_low_done;
static TickType_t high_release, high_observed, low_finish;
static TaskHandle_t a, b;

static void mark(void *parameter)
{
    unsigned tag = *(const unsigned *)parameter;
    unsigned index = atomic_fetch_add(&checkpoint_count, 1);
    configASSERT(index < 2);
    atomic_store(&checkpoints[index], tag);
    vTaskSuspend(NULL);
    configASSERT(0);
}

static void high(void *unused)
{
    (void)unused;
    TickType_t origin = xTaskGetTickCount();
    high_release = origin + 5;
    vTaskDelay(5);
    high_observed = xTaskGetTickCount();
    atomic_store(&high_saw_low_done, atomic_load(&low_done));
    atomic_store(&high_done, 1);
    vTaskSuspend(NULL);
    configASSERT(0);
}

static void low(void *unused)
{
    (void)unused;
    TickType_t start = xTaskGetTickCount();
    while (xTaskGetTickCount() - start < 15) {}
    low_finish = xTaskGetTickCount();
    atomic_store(&low_done, 1);
    vTaskSuspend(NULL);
    configASSERT(0);
}

static void controller(void *unused)
{
    (void)unused;
    const unsigned requests[] = {25, 15, 5};
    for (unsigned i = 0; i < sizeof requests / sizeof requests[0]; ++i)
        configASSERT(pdMS_TO_TICKS(requests[i]) == (requests[i] * configTICK_RATE_HZ) / 1000u);

    configASSERT(eTaskGetState(a) == eReady && eTaskGetState(b) == eReady);
    configASSERT(atomic_load(&checkpoint_count) == 0);
    vTaskDelay(10);
    configASSERT(atomic_load(&checkpoint_count) == 2);
    configASSERT(atomic_load(&checkpoints[0]) == (B_PRIORITY > 2 ? 2u : 1u));
    configASSERT(atomic_load(&checkpoints[1]) == (B_PRIORITY > 2 ? 1u : 2u));

    configASSERT(xTaskCreate(high, "high", 4096, NULL, 3, NULL) == pdPASS);
    configASSERT(xTaskCreate(low, "low", 4096, NULL, 2, NULL) == pdPASS);
    vTaskDelay(35);
    configASSERT(atomic_load(&high_done) && atomic_load(&low_done));
    configASSERT(high_observed >= high_release);
    configASSERT(atomic_load(&high_saw_low_done) == (configUSE_PREEMPTION ? 0u : 1u));
    if(configUSE_PREEMPTION) configASSERT(high_observed <= low_finish);
    else configASSERT(high_observed >= low_finish);

    /* Actual absolute-delay bookkeeping is independent of host wake latency.
     * Relative delay returns void; positive absolute delay returns pdTRUE.
     * The later deliberately missed and equal-target calls do not block. */
    TickType_t previous = xTaskGetTickCount();
    const TickType_t target = previous + 20;
    configASSERT(xTaskDelayUntil(&previous, 20) == pdTRUE);
    configASSERT(previous == target && xTaskGetTickCount() >= target);
    TickType_t now = xTaskGetTickCount();
    previous = now - 5;
    configASSERT(xTaskDelayUntil(&previous, 2) == pdFALSE);
    configASSERT(previous == now - 3);
    now = xTaskGetTickCount();
    previous = now - 2;
    configASSERT(xTaskDelayUntil(&previous, 2) == pdFALSE);
    configASSERT(previous == now);
    printf("PASS: native scheduling preemption=%u; priority B=%u; high saw low done=%u; tick rate=%u; ms 25/15/5=%u/%u/%u; absolute delay positive/past/equal verified\n",
        configUSE_PREEMPTION, B_PRIORITY, atomic_load(&high_saw_low_done), configTICK_RATE_HZ,
        (unsigned)pdMS_TO_TICKS(25), (unsigned)pdMS_TO_TICKS(15), (unsigned)pdMS_TO_TICKS(5));
    fflush(stdout);
    exit(EXIT_SUCCESS);
}

int main(void)
{
    static unsigned tags[] = {1, 2};
    configASSERT(xTaskCreate(mark, "a", 4096, &tags[0], 2, &a) == pdPASS);
    configASSERT(xTaskCreate(mark, "b", 4096, &tags[1], B_PRIORITY, &b) == pdPASS);
    configASSERT(xTaskCreate(controller, "check", 4096, NULL, 4, NULL) == pdPASS);
    vTaskStartScheduler();
    return EXIT_FAILURE;
}
