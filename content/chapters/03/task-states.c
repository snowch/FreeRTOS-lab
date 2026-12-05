#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define WORKER_DELAY_TICKS 4
#define CAPTURE_TICKS 8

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

/* Ask the actual kernel about a task at this point in time. */
static void sample_state(TaskHandle_t task)
{
    eTaskState state = eTaskGetState(task);
    unsigned tick = xTaskGetTickCount();
    configASSERT(sample_count < 5);
    samples[sample_count].task = task == observer_handle ? "Observer" : "Worker";
    samples[sample_count].tick = tick;
    samples[sample_count].state = state;
    ++sample_count;
    lab_event(61, (unsigned)task, tick, (unsigned)state);
}

static void worker(void *parameter)
{
    (void)parameter;
    /* Phase 1 means the worker reached its delay. */
    worker_start = xTaskGetTickCount();
    lab_event(63, 4, worker_start, 1);
    vTaskDelay(WORKER_DELAY_TICKS);
    /* Phase 2 means it is executing again after the delay. */
    worker_continue = xTaskGetTickCount();
    lab_event(63, 4, worker_continue, 2);
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void observer(void *parameter)
{
    (void)parameter;
    /* The kernel creates the Idle task during scheduler startup. */
    TaskHandle_t idle = xTaskGetIdleTaskHandle();
    lab_event(40, (unsigned)idle, 0, 0);

    sample_state(observer_handle);
    sample_state(worker_handle);

    delay_until(1);
    sample_state(worker_handle);

    delay_until(4);
    sample_state(worker_handle);

    delay_until(6);
    sample_state(worker_handle);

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
    lab_event(100, 5, 0, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(WORKER_DELAY_TICKS >= 2 && WORKER_DELAY_TICKS <= 6);
    configASSERT(xTaskCreate(worker, "Worker", 256, NULL, 2, &worker_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 3, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    lab_event(40, (unsigned)worker_handle, 4, 0);
    vTaskStartScheduler();
    configASSERT(0); /* Unexpected scheduler return. */
    return 0;
}

void vApplicationTickHook(void) {}
