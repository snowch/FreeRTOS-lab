#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define LOW_WORK_TICKS 3
#define HIGH_WORK_TICKS 1
#define PERIOD_TICKS 5
#define DEADLINE_TICKS 1
#define JOBS 3
#define CAPTURE_TICKS 16

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned planned, due, start, completion, call, target, returned, result;
} HighObservation;
static HighObservation high_jobs[JOBS];
static unsigned low_start[JOBS], low_end[JOBS];
static TickType_t origin;
static TaskHandle_t low_handle;

/* Bounded no-wrap capture: if a target has passed, don't delay by subtraction. */
static void wait_until(TickType_t target)
{
    TickType_t now = xTaskGetTickCount();
    if (now < target)
        vTaskDelay(target - now);
}

static void low_task(void *parameter)
{
    (void)parameter;
    /* High has higher priority and establishes origin before its first delay. */
    for (unsigned i = 0; i < JOBS; ++i) {
        wait_until(origin + i * PERIOD_TICKS);
        low_start[i] = xTaskGetTickCount();
        lab_event(63, 2, low_start[i], 1);
        volatile unsigned spins = 0;
        while (xTaskGetTickCount() - low_start[i] < LOW_WORK_TICKS)
            ++spins;
        low_end[i] = xTaskGetTickCount();
        lab_event(63, 2, low_end[i], 2);
    }
    /* This is a finite capture. High checks this task has finished writing. */
    for (;;) vTaskSuspend(NULL);
}

static void high_task(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    TickType_t previous_wake = origin + 1;
    wait_until(previous_wake);

    for (unsigned i = 0; i < JOBS; ++i) {
        HighObservation *job = &high_jobs[i];
        job->planned = origin + 1 + i * PERIOD_TICKS;
        job->due = job->planned + DEADLINE_TICKS;
        job->start = xTaskGetTickCount();
        lab_event(30, i + 1, job->planned, job->due); /* Planned, not observed. */
        lab_event(31, i + 1, job->start, 0);

        volatile unsigned spins = 0;
        while (xTaskGetTickCount() - job->start < HIGH_WORK_TICKS)
            ++spins;
        job->completion = xTaskGetTickCount();
        lab_event(32, i + 1, job->completion, 0);

        if (i + 1 < JOBS) {
            job->call = xTaskGetTickCount();
            job->target = previous_wake + PERIOD_TICKS;
            lab_event(71, i + 1, job->call, job->target);
            job->result = xTaskDelayUntil(&previous_wake, PERIOD_TICKS);
            job->returned = xTaskGetTickCount();
            lab_event(72, i + 1, job->returned, job->result);
        }
    }

    wait_until(origin + CAPTURE_TICKS);
    /* Don't read another task's log until it has parked. Bounded fallback
       avoids an infinite wait if an edit prevents completion. */
    for (unsigned n = 0; n < 16 && eTaskGetState(low_handle) != eSuspended; ++n)
        vTaskDelay(1);
    configASSERT(eTaskGetState(low_handle) == eSuspended);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    for (unsigned i = 0; i < JOBS; ++i)
        printf("Low job %u: start %u, completion %u\n", i + 1, low_start[i], low_end[i]);
    unsigned misses = 0;
    for (unsigned i = 0; i < JOBS; ++i) {
        const HighObservation *job = &high_jobs[i];
        unsigned late = job->completion > job->due;
        misses += late;
        printf("High job %u: planned %u, due %u, start %u, completion %u",
               i + 1, job->planned, job->due, job->start, job->completion);
        printf(", response %u, lateness %u, %s\n",
               job->completion - job->planned, job->start - job->planned,
               late ? "late" : "on time");
        if (i + 1 < JOBS)
            printf("Wait after high job %u: call %u, target %u, returned %u, result %s\n",
                   i + 1, job->call, job->target, job->returned,
                   job->result == pdTRUE ? "pdTRUE" : "pdFALSE");
    }
    printf("High start intervals (ticks): %u, %u\n",
           high_jobs[1].start - high_jobs[0].start,
           high_jobs[2].start - high_jobs[1].start);
    printf("Completed jobs: %u; misses: %u; capture tick: %u\n", (unsigned)JOBS, misses, horizon);
    lab_event(100, JOBS, misses, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t high_handle;
    configASSERT(LOW_WORK_TICKS >= 1 && LOW_WORK_TICKS <= 3);
    configASSERT(HIGH_WORK_TICKS >= 1 && HIGH_WORK_TICKS <= 2);
    configASSERT(xTaskCreate(high_task, "High", 256, NULL, 3, &high_handle) == pdPASS);
    configASSERT(xTaskCreate(low_task, "Low", 256, NULL, 2, &low_handle) == pdPASS);
    lab_event(40, (unsigned)high_handle, 1, 0);
    lab_event(40, (unsigned)low_handle, 2, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
