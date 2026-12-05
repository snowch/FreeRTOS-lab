#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define SECOND_WORK 2
#define PERIOD_TICKS 4
#define DEADLINE_TICKS 3
#define JOBS 3
#define CAPTURE_TICKS 14

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned planned, due, start, completion, call, target, returned, result;
} Observation;
static Observation jobs[JOBS];

static void sample(void *parameter)
{
    (void)parameter;
    const unsigned work_ticks[JOBS] = {1, SECOND_WORK, 2};
    TickType_t origin = xTaskGetTickCount();
    TickType_t previous_wake = origin;

    for (unsigned i = 0; i < JOBS; ++i) {
        Observation *job = &jobs[i];
        job->planned = origin + i * PERIOD_TICKS;
        job->due = job->planned + DEADLINE_TICKS;
        job->start = xTaskGetTickCount();
        lab_event(30, i + 1, job->planned, job->due); /* The original plan. */
        lab_event(31, i + 1, job->start, 0);

        volatile unsigned spins = 0;
        while (xTaskGetTickCount() - job->start < work_ticks[i])
            ++spins;
        job->completion = xTaskGetTickCount();
        lab_event(32, i + 1, job->completion, 0);

        if (i + 1 < JOBS) {
            job->call = xTaskGetTickCount();
            job->target = previous_wake + PERIOD_TICKS;
            lab_event(71, i + 1, job->call, job->target);
            /* The API maintains the original phase even when it cannot wait. */
            job->result = xTaskDelayUntil(&previous_wake, PERIOD_TICKS);
            job->returned = xTaskGetTickCount();
            lab_event(72, i + 1, job->returned, job->result);
        }
    }

    TickType_t now = xTaskGetTickCount();
    if (now < origin + CAPTURE_TICKS)
        vTaskDelay(origin + CAPTURE_TICKS - now);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    unsigned misses = 0;
    for (unsigned i = 0; i < JOBS; ++i) {
        const Observation *job = &jobs[i];
        unsigned late = job->completion > job->due;
        misses += late;
        printf("Job %u: planned %u, due %u, start %u, completion %u",
               i + 1, job->planned, job->due, job->start, job->completion);
        printf(", response %u, lateness %u, %s\n",
               job->completion - job->planned, job->start - job->planned,
               late ? "late" : "on time");
        if (i + 1 < JOBS)
            printf("Wait after job %u: call %u, target %u, returned %u, result %s\n",
                   i + 1, job->call, job->target, job->returned,
                   job->result == pdTRUE ? "pdTRUE" : "pdFALSE");
    }
    printf("Completed jobs: %u; misses: %u; capture tick: %u\n", (unsigned)JOBS, misses, horizon);
    lab_event(100, JOBS, misses, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t task;
    configASSERT(SECOND_WORK >= 1 && SECOND_WORK <= 6);
    configASSERT(xTaskCreate(sample, "Sample", 256, NULL, 3, &task) == pdPASS);
    lab_event(40, (unsigned)task, 1, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
