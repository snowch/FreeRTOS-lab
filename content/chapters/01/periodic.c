#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define READING_BASE 37
#define READING_PERIOD_TICKS 4
#define STATUS_PERIOD_TICKS 6
#define READING_COUNT 4
#define HORIZON_TICKS (READING_COUNT * READING_PERIOD_TICKS)

/* Finish the timed capture before reporting its recorded values. */
extern void lab_trace_seal(unsigned tick);
/* Lab helper: record a checkpoint from the running C program. */
extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);

/* Store observations in fixed-size buffers for this bounded capture.
   Only the task that recorded a value writes that value. */
typedef struct {
    unsigned tick, value;
} Sample;
static Sample readings[80], statuses[80];
static unsigned status_count;

/* Bounded, no-wrap demonstration: fail if a target tick is missed. */
static void delay_until(TickType_t target)
{
    TickType_t now = xTaskGetTickCount();
    configASSERT(now <= target);
    if (now < target)
        vTaskDelay(target - now);
    configASSERT(xTaskGetTickCount() == target);
}

static void sensor_task(void *parameter)
{
    (void)parameter;
    TickType_t origin = xTaskGetTickCount();
    unsigned last_reading = 0;
    for (unsigned n = 0; n < READING_COUNT; ++n) {
        delay_until(origin + n * READING_PERIOD_TICKS);
        last_reading = READING_BASE + n; /* Synthetic sensor reading. */
        readings[n].tick = xTaskGetTickCount();
        readings[n].value = last_reading;
        lab_event(20, n + 1, readings[n].tick, readings[n].value);
    }
    delay_until(origin + HORIZON_TICKS);
    /* End this bounded browser capture, not the task function. */
    unsigned horizon = xTaskGetTickCount();
    unsigned captured_status_count = status_count;
    lab_trace_seal(horizon);
    for (unsigned n = 0; n < READING_COUNT; ++n)
        printf("Sensor reading %u: tick %u, value %u\n", n + 1,
               readings[n].tick, readings[n].value);
    for (unsigned n = 0; n < captured_status_count; ++n)
        printf("Status update %u: tick %u, indicator %u\n", n + 1,
               statuses[n].tick, statuses[n].value);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, READING_COUNT, last_reading, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void status_task(void *parameter)
{
    (void)parameter;
    TickType_t origin = xTaskGetTickCount();
    for (unsigned n = 0;; ++n) {
        delay_until(origin + n * STATUS_PERIOD_TICKS);
        unsigned indicator = (n + 1) % 2; /* Alternates 1, 0. */
        if (n == 80) {
            for (;;) vTaskDelay(portMAX_DELAY);
        }
        statuses[n].tick = xTaskGetTickCount();
        statuses[n].value = indicator;
        ++status_count;
        lab_event(21, n + 1, statuses[n].tick, statuses[n].value);
    }
}

int main(void)
{
    TaskHandle_t sensor, status;
    configASSERT(READING_COUNT > 0 && READING_COUNT <= 80);
    configASSERT(READING_PERIOD_TICKS > 0 && READING_PERIOD_TICKS <= 80);
    configASSERT(HORIZON_TICKS <= 80);
    configASSERT(STATUS_PERIOD_TICKS > 0 && STATUS_PERIOD_TICKS <= HORIZON_TICKS);
    configASSERT(xTaskCreate(sensor_task, "sensor", 256, NULL, 3, &sensor) == pdPASS);
    configASSERT(xTaskCreate(status_task, "status", 256, NULL, 2, &status) == pdPASS);
    /* Map actual task handles to application tags for this capture. */
    lab_event(40, (unsigned)sensor, 1, 0);
    lab_event(40, (unsigned)status, 2, 0);
    vTaskStartScheduler();
    configASSERT(0); /* Unexpected: the scheduler must not return. */
    return 0;
}

/* The fixed lab kernel includes this optional tick callback. */
void vApplicationTickHook(void) {}
