#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define REQUEST_MS 25

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

static void measure(void *parameter)
{
    (void)parameter;
    /* Use the kernel's own integer conversion, with the selected tick rate. */
    TickType_t ticks = pdMS_TO_TICKS(REQUEST_MS);
    TickType_t start = xTaskGetTickCount();
    lab_event(70, REQUEST_MS, start, ticks);
    lab_event(31, 1, start, 0);
    if (ticks > 0) {
        lab_event(71, 1, start, start + ticks);
        vTaskDelay(ticks);
    }
    TickType_t end = xTaskGetTickCount();
    if (ticks > 0)
        lab_event(72, 1, end, 2); /* vTaskDelay has no return value. */
    lab_event(32, 1, end, 0);

    /* End the capture after the observations, including a zero-tick case. */
    vTaskDelay(1);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);
    printf("Tick rate: %u Hz\n", (unsigned)configTICK_RATE_HZ);
    printf("Requested delay: %u ms -> %u ticks\n",
           (unsigned)REQUEST_MS, (unsigned)ticks);
    printf("Wait start: %u, completion: %u, elapsed: %u ticks (%s)\n",
           (unsigned)start, (unsigned)end, (unsigned)(end - start),
           ticks > 0 ? "delay called" : "zero ticks; no delay");
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, 1, ticks, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t task;
    configASSERT(REQUEST_MS >= 1 && REQUEST_MS <= 60);
    configASSERT(xTaskCreate(measure, "Measure", 256, NULL, 2, &task) == pdPASS);
    lab_event(40, (unsigned)task, 1, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
