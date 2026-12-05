#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define WAIT_TICKS 3
#define USE_BUSY_WAIT 0
#define CAPTURE_TICKS 10

/* Finish the timed capture before reporting its recorded values. */
extern void lab_trace_seal(unsigned tick);
extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);

static unsigned status_ticks[CAPTURE_TICKS], status_count;

static void sensor(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    TickType_t start = xTaskGetTickCount();
    lab_event(50, 1, start, WAIT_TICKS);

    /* Model a conversion that needs a selected interval to finish. */
    if (USE_BUSY_WAIT) {
        volatile unsigned spins = 0;
        while (xTaskGetTickCount() - start < WAIT_TICKS)
            ++spins;
    } else {
        vTaskDelay(WAIT_TICKS);
    }
    TickType_t completion = xTaskGetTickCount();
    lab_event(51, 1, completion, 0);

    TickType_t target = start + CAPTURE_TICKS;
    TickType_t now = xTaskGetTickCount();
    configASSERT(now < target);
    vTaskDelay(target - now);
    configASSERT(xTaskGetTickCount() == target);
    unsigned horizon = xTaskGetTickCount();
    unsigned captured_status_count = status_count;
    lab_trace_seal(horizon);
    printf("Wait started at tick %u, completed at tick %u\n",
           (unsigned)start, (unsigned)completion);
    unsigned before = 0;
    for (unsigned n = 0; n < captured_status_count; ++n) {
        printf("Status update at tick %u\n", status_ticks[n]);
        if (status_ticks[n] < completion)
            ++before;
    }
    printf("Status updates before completion: %u\n", before);
    lab_event(100, 1, 0, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void status(void *parameter)
{
    (void)parameter;
    for (unsigned n = 1;; ++n) {
        unsigned tick = xTaskGetTickCount();
        if (status_count < CAPTURE_TICKS)
            status_ticks[status_count++] = tick;
        lab_event(21, n, tick, n % 2);
        vTaskDelay(1);
    }
}

int main(void)
{
    TaskHandle_t sensor_handle, status_handle;
    configASSERT(WAIT_TICKS >= 1 && WAIT_TICKS <= 7);
    configASSERT(USE_BUSY_WAIT == 0 || USE_BUSY_WAIT == 1);
    configASSERT(xTaskCreate(sensor, "Sensor", 256, NULL, 3, &sensor_handle) == pdPASS);
    configASSERT(xTaskCreate(status, "Status", 256, NULL, 2, &status_handle) == pdPASS);
    lab_event(40, (unsigned)sensor_handle, 1, 0);
    lab_event(40, (unsigned)status_handle, 2, 0);
    vTaskStartScheduler();
    configASSERT(0); /* Unexpected scheduler return. */
    return 0;
}

void vApplicationTickHook(void) {}
