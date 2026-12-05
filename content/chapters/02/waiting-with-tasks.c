#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define CONVERSION_WAIT_TICKS 5
#define BUTTON_AT 1
#define HORIZON_TICKS 10

/* Finish the timed capture before reporting its recorded values. */
extern void lab_trace_seal(unsigned tick);
extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);

/* One synthetic input, latched once by the fixed tick callback.
   It stays pending; only status_task records its first observation. */
static volatile unsigned button_pending;
/* Status writes these once; sensor reads them at the final horizon.
   These flags are a narrow single-core fixture, not general synchronization. */
static volatile unsigned button_observed, observed_at, pending_at;

void vApplicationTickHook(void)
{
    TickType_t now = xTaskGetTickCountFromISR();
    if (!button_pending && now == BUTTON_AT) {
        pending_at = now;
        button_pending = 1;
        lab_event(52, 2, now, 0);
    }
}

static void sensor_task(void *parameter)
{
    (void)parameter;
    TickType_t start = xTaskGetTickCount();
    lab_event(50, 1, start, CONVERSION_WAIT_TICKS);
    /* Represent a peripheral conversion wait by blocking this task. */
    vTaskDelay(CONVERSION_WAIT_TICKS);
    TickType_t completion = xTaskGetTickCount();
    lab_event(51, 1, completion, 0);
    TickType_t elapsed = xTaskGetTickCount() - start;
    configASSERT(elapsed < HORIZON_TICKS);
    vTaskDelay(HORIZON_TICKS - elapsed);
    configASSERT(button_observed);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);
    printf("Conversion completed at tick %u\n", (unsigned)completion);
    printf("Button pending at tick %u, observed at tick %u\n",
           pending_at, observed_at);
    printf("Button observation delay: %u ticks\n", observed_at - pending_at);
    lab_event(100, button_observed, observed_at - BUTTON_AT, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void status_task(void *parameter)
{
    (void)parameter;
    for (;;) {
        if (button_pending && !button_observed) {
            observed_at = xTaskGetTickCount();
            lab_event(53, 2, observed_at, 0);
            button_observed = 1;
        }
        vTaskDelay(1);
    }
}

int main(void)
{
    TaskHandle_t sensor, status;
    configASSERT(CONVERSION_WAIT_TICKS > 0 && CONVERSION_WAIT_TICKS < HORIZON_TICKS);
    configASSERT(BUTTON_AT > 0 && BUTTON_AT < HORIZON_TICKS);
    configASSERT(xTaskCreate(sensor_task, "sensor", 256, NULL, 3, &sensor) == pdPASS);
    configASSERT(xTaskCreate(status_task, "status", 256, NULL, 2, &status) == pdPASS);
    lab_event(40, (unsigned)sensor, 1, 0);
    lab_event(40, (unsigned)status, 2, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}
