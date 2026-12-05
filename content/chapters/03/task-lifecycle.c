#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define INTENDED_WAKE_TICK 3
#define RESUME_TICK 5
#define CAPTURE_TICKS 9

/* Finish the timed capture before reporting its recorded values. */
extern void lab_trace_seal(unsigned tick);
extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);

static TaskHandle_t observer_handle, worker_handle;

typedef struct {
    const char *task;
    unsigned tick;
    eTaskState state;
} StateSample;
static StateSample samples[5];
static unsigned sample_count;
static unsigned worker_start, worker_continue;
static unsigned delete_request;

static const char *state_name(eTaskState state)
{
    switch (state) {
        case eRunning: return "Running";
        case eReady: return "Ready";
        case eBlocked: return "Blocked";
        case eSuspended: return "Suspended";
        default: return "Other";
    }
}

static void delay_until(TickType_t target)
{
    TickType_t now = xTaskGetTickCount();
    configASSERT(now <= target);
    if (now < target)
        vTaskDelay(target - now);
    configASSERT(xTaskGetTickCount() == target);
}

static void sample_worker(void)
{
    /* Only call before the worker can delete itself. */
    eTaskState state = eTaskGetState(worker_handle);
    unsigned tick = xTaskGetTickCount();
    configASSERT(sample_count < 5);
    samples[sample_count].task = "Worker";
    samples[sample_count].tick = tick;
    samples[sample_count].state = state;
    ++sample_count;
    lab_event(61, (unsigned)worker_handle, tick, (unsigned)state);
}

static void worker(void *parameter)
{
    (void)parameter;
    worker_start = xTaskGetTickCount();
    lab_event(63, 4, worker_start, 1);
    vTaskDelay(INTENDED_WAKE_TICK);
    worker_continue = xTaskGetTickCount();
    lab_event(63, 4, worker_continue, 2);

    /* This is an application request marker, not the kernel deletion hook. */
    delete_request = xTaskGetTickCount();
    lab_event(62, (unsigned)worker_handle, delete_request, 3);
    worker_handle = NULL;
    vTaskDelete(NULL); /* Delete the calling task; it must not return. */
    configASSERT(0);
    for (;;) {}
}

static void observer(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);

    delay_until(1);
    sample_worker(); /* Blocked in the original delay. */
    lab_event(62, (unsigned)worker_handle, xTaskGetTickCount(), 1);
    vTaskSuspend(worker_handle);
    sample_worker();

    delay_until(INTENDED_WAKE_TICK);
    sample_worker(); /* Still suspended, despite the old wake tick. */

    delay_until(RESUME_TICK);
    sample_worker();
    lab_event(62, (unsigned)worker_handle, xTaskGetTickCount(), 2);
    vTaskResume(worker_handle);
    sample_worker(); /* Ready, while the higher-priority observer runs. */

    /* From here on, the worker may self-delete. Never query its handle. */
    delay_until(CAPTURE_TICKS);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);
    for (unsigned i = 0; i < sample_count; ++i) {
        const StateSample *sample = &samples[i];
        printf("%s at tick %u: %s\n", sample->task, sample->tick,
               state_name(sample->state));
    }
    printf("Worker entered delay at tick %u, continued at tick %u\n",
           worker_start, worker_continue);
    printf("Worker requested self-delete at tick %u\n", delete_request);
    lab_event(100, 5, 0, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(RESUME_TICK > INTENDED_WAKE_TICK && RESUME_TICK <= 7);
    configASSERT(xTaskCreate(worker, "Worker", 256, NULL, 2, &worker_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 3, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    lab_event(40, (unsigned)worker_handle, 4, 0);
    vTaskStartScheduler();
    configASSERT(0); /* Unexpected scheduler return. */
    return 0;
}

void vApplicationTickHook(void) {}
