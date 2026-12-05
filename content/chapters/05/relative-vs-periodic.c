#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define USE_ABSOLUTE 0
#define SECOND_WORK 2
#define PERIOD_TICKS 5
#define JOBS 4
#define CAPTURE_TICKS 26

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned planned, start, completion, call, target, returned, result;
} Observation;
static Observation jobs[JOBS];

static void periodic_task(void *parameter)
{
    (void)parameter;
    const unsigned work_ticks[JOBS] = {1, SECOND_WORK, 3, 1};
    TickType_t origin = xTaskGetTickCount();
    /* xTaskDelayUntil updates this absolute phase, not actual start time. */
    TickType_t previous_wake = origin;

    for (unsigned i = 0; i < JOBS; ++i) {
        Observation *job = &jobs[i];
        job->planned = origin + i * PERIOD_TICKS;
        job->start = xTaskGetTickCount();
        lab_event(74, i + 1, job->planned, 0); /* Plan, not an observed release. */
        lab_event(31, i + 1, job->start, 0);

        /* Stay ready until this elapsed-tick target; not measured CPU demand. */
        volatile unsigned spins = 0;
        while (xTaskGetTickCount() - job->start < work_ticks[i])
            ++spins;
        job->completion = xTaskGetTickCount();
        lab_event(32, i + 1, job->completion, 0);

        if (i + 1 < JOBS) {
            job->call = xTaskGetTickCount();
            job->target = USE_ABSOLUTE
                ? previous_wake + PERIOD_TICKS : job->call + PERIOD_TICKS;
            lab_event(71, i + 1, job->call, job->target);
            if (USE_ABSOLUTE)
                job->result = xTaskDelayUntil(&previous_wake, PERIOD_TICKS);
            else {
                vTaskDelay(PERIOD_TICKS);
                job->result = 2; /* void: there is no API return value. */
            }
            job->returned = xTaskGetTickCount();
            lab_event(72, i + 1, job->returned, job->result);
        }
    }

    TickType_t now = xTaskGetTickCount();
    if (now < origin + CAPTURE_TICKS)
        vTaskDelay(origin + CAPTURE_TICKS - now);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Wait rule: %s\n", USE_ABSOLUTE
           ? "absolute xTaskDelayUntil" : "relative vTaskDelay");
    for (unsigned i = 0; i < JOBS; ++i) {
        const Observation *job = &jobs[i];
        printf("Job %u: planned %u, start %u, completion %u, lateness %u\n",
               i + 1, job->planned, job->start, job->completion,
               job->start - job->planned);
        if (i + 1 < JOBS)
            printf("Wait after job %u: call %u, target %u, returned %u, result %s\n",
                   i + 1, job->call, job->target, job->returned,
                   job->result == 2 ? "void" : job->result == pdTRUE ? "pdTRUE" : "pdFALSE");
    }
    printf("Start intervals (ticks): %u, %u, %u\n",
           jobs[1].start - jobs[0].start, jobs[2].start - jobs[1].start,
           jobs[3].start - jobs[2].start);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, JOBS, 0, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t task;
    configASSERT(USE_ABSOLUTE == 0 || USE_ABSOLUTE == 1);
    configASSERT(SECOND_WORK >= 1 && SECOND_WORK <= 6);
    configASSERT(xTaskCreate(periodic_task, "Periodic", 256, NULL, 3, &task) == pdPASS);
    lab_event(40, (unsigned)task, 1, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
