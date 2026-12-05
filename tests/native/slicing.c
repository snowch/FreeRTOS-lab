/* Compare two equal-priority tasks that do not voluntarily yield. */
#include "FreeRTOS.h"
#include "task.h"
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>

static atomic_uint ran[2];

static void busy(void *parameter)
{
    unsigned index = *(const unsigned *)parameter;
    configASSERT(index < 2);
    atomic_store(&ran[index], 1);
    /* Deliberately no RTOS calls: only host tick preemption can switch. */
    for (;;) {}
}

static void controller(void *unused)
{
    (void) unused;
    /* Both peers are ready, but neither can outrank this controller. */
    configASSERT(atomic_load(&ran[0]) == 0 && atomic_load(&ran[1]) == 0);
    TickType_t before = xTaskGetTickCount();
    vTaskDelay(20);
    configASSERT(xTaskGetTickCount() - before >= 20);

    /* With slicing, each peer should have executed. Without it, whichever
     * ready-list member ran first monopolizes priority 2 until we wake.
     * We deliberately do not assert a particular peer starts first.
     */
    unsigned peers = atomic_load(&ran[0]) + atomic_load(&ran[1]);
    configASSERT(peers == (configUSE_TIME_SLICING ? 2u : 1u));
    printf("PASS: slicing=%d; busy peers=%u; high woke through busy loops\n",
           configUSE_TIME_SLICING, peers);
    fflush(stdout);
    exit(EXIT_SUCCESS);
}

int main(void)
{
    static unsigned indices[] = {0, 1};
    configASSERT(xTaskCreate(busy, "peer-a", 4096, &indices[0], 2, NULL) == pdPASS);
    configASSERT(xTaskCreate(busy, "peer-b", 4096, &indices[1], 2, NULL) == pdPASS);
    configASSERT(xTaskCreate(controller, "check", 4096, NULL, 3, NULL) == pdPASS);
    vTaskStartScheduler();
    return EXIT_FAILURE;
}
