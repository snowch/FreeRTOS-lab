#include "FreeRTOS.h"
#include "task.h"

#define JOB_PERIOD_TICKS 8
#define DEADLINE_TICKS 3
#define WORK_TICKS 2
#define STATUS_PERIOD_TICKS 2
#define JOB_COUNT 4
#define HORIZON_TICKS (JOB_COUNT * JOB_PERIOD_TICKS)

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);

/* Bounded, no-wrap demonstration: fail if a release target is missed. */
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
    for (unsigned job = 1; job <= JOB_COUNT; ++job) {
        delay_until(origin + (job - 1) * JOB_PERIOD_TICKS);
        TickType_t release = xTaskGetTickCount();
        TickType_t due = release + DEADLINE_TICKS;
        lab_event(30, job, release, due);

        TickType_t start = xTaskGetTickCount();
        lab_event(31, job, start, 0);
        /* Synthetic demand: keep this task ready and executing until
           the requested number of actual emulated kernel ticks elapses. */
        volatile unsigned work = 0;
        while (xTaskGetTickCount() - start < WORK_TICKS)
            ++work;
        lab_event(32, job, xTaskGetTickCount(), 0);
    }
    delay_until(origin + HORIZON_TICKS);
    lab_event(100, JOB_COUNT, WORK_TICKS, xTaskGetTickCount());
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void status_task(void *parameter)
{
    (void)parameter;
    for (unsigned n = 1;; ++n) {
        lab_event(21, n, xTaskGetTickCount(), n % 2);
        vTaskDelay(STATUS_PERIOD_TICKS);
    }
}

int main(void)
{
    TaskHandle_t sensor, status;
    /* Keep this experiment bounded: each job fits its release period,
       even when it misses its shorter deadline. */
    configASSERT(JOB_COUNT > 0 && JOB_COUNT <= 80);
    configASSERT(JOB_PERIOD_TICKS > 0 && JOB_PERIOD_TICKS <= 80);
    configASSERT(HORIZON_TICKS <= 80);
    configASSERT(DEADLINE_TICKS > 0 && DEADLINE_TICKS <= JOB_PERIOD_TICKS);
    configASSERT(WORK_TICKS > 0 && WORK_TICKS < JOB_PERIOD_TICKS);
    configASSERT(STATUS_PERIOD_TICKS > 0);
    configASSERT(xTaskCreate(sensor_task, "sensor", 256, NULL, 3, &sensor) == pdPASS);
    configASSERT(xTaskCreate(status_task, "status", 256, NULL, 2, &status) == pdPASS);
    lab_event(40, (unsigned)sensor, 1, 0);
    lab_event(40, (unsigned)status, 2, 0);
    vTaskStartScheduler();
    configASSERT(0); /* Unexpected: the scheduler must not return. */
    return 0;
}

void vApplicationTickHook(void) {}
