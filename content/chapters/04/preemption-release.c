#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define LOW_WORK_TICKS 3
#define JOB_COUNT 3
#define PERIOD_TICKS 4
#define HIGH_OFFSET_TICKS 2
#define CAPTURE_TICKS 12

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned release, start, finish;
} Job;

static Job low_jobs[JOB_COUNT], high_jobs[JOB_COUNT];
static TickType_t origin;
static volatile unsigned low_count, high_count;

/* Wait until an offset from the common origin if it has not passed. */
static void wait_until(unsigned offset)
{
    TickType_t elapsed = xTaskGetTickCount() - origin;
    if (elapsed < offset)
        vTaskDelay(offset - elapsed);
}

static void low(void *parameter)
{
    (void)parameter;
    for (unsigned i = 0; i < JOB_COUNT; ++i) {
        unsigned release = i * PERIOD_TICKS;
        wait_until(release);
        TickType_t start = xTaskGetTickCount();
        low_jobs[i].release = release;
        low_jobs[i].start = start - origin;
        lab_event(63, 1, start, 10 * (i + 1) + 1);
        /* Elapsed ticks, not CPU execution demand: Low can be preempted
           during this interval while staying eligible to run. */
        volatile unsigned spins = 0;
        while (xTaskGetTickCount() - start < LOW_WORK_TICKS)
            ++spins;
        TickType_t finish = xTaskGetTickCount();
        low_jobs[i].finish = finish - origin;
        lab_event(63, 1, finish, 10 * (i + 1) + 2);
        ++low_count;
    }
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void high(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    for (unsigned i = 0; i < JOB_COUNT; ++i) {
        unsigned release = HIGH_OFFSET_TICKS + i * PERIOD_TICKS;
        wait_until(release);
        TickType_t start = xTaskGetTickCount();
        high_jobs[i].release = release;
        high_jobs[i].start = start - origin;
        lab_event(63, 2, start, 10 * (i + 1) + 1);
        /* The short job here is a checkpoint, not a physical workload. */
        TickType_t finish = xTaskGetTickCount();
        high_jobs[i].finish = finish - origin;
        lab_event(63, 2, finish, 10 * (i + 1) + 2);
        ++high_count;
    }
    /* Give Low a bounded opportunity to finish. In cooperative mode a
       delay expiring makes High ready; it need not run at that instant. */
    wait_until(CAPTURE_TICKS);
    for (unsigned waits = 0; waits < 4 && low_count < JOB_COUNT; ++waits)
        vTaskDelay(1);
    configASSERT(low_count == JOB_COUNT && high_count == JOB_COUNT);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);
    printf("Capture origin tick %u; job times are offsets in ticks\n", (unsigned)origin);
    for (unsigned i = 0; i < JOB_COUNT; ++i) {
        const Job *job = &low_jobs[i];
        printf("Low job %u: release %u, start %u, finish %u\n",
               i + 1, job->release, job->start, job->finish);
    }
    for (unsigned i = 0; i < JOB_COUNT; ++i) {
        const Job *job = &high_jobs[i];
        unsigned response = job->finish - job->release;
        printf("High job %u: release %u, start %u, finish %u, response %u %s\n",
               i + 1, job->release, job->start, job->finish,
               response, response == 1 ? "tick" : "ticks");
    }
    lab_event(100, low_count, high_count, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t low_handle, high_handle;
    configASSERT(LOW_WORK_TICKS >= 1 && LOW_WORK_TICKS <= 3);
    configASSERT(xTaskCreate(low, "Low", 256, NULL, 2, &low_handle) == pdPASS);
    configASSERT(xTaskCreate(high, "High", 256, NULL, 3, &high_handle) == pdPASS);
    lab_event(40, (unsigned)low_handle, 1, 0);
    lab_event(40, (unsigned)high_handle, 2, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
