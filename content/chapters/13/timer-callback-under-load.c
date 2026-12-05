#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "timers.h"

#define BACKGROUND_END_TICK 6
#define BACKGROUND_ITERATION_LIMIT 2000000
#define CAPTURE_TICKS 12

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned id;
} TimerId;

static TimerId timer_id = {1};
static TimerHandle_t timer_handle;
static TaskHandle_t daemon_handle, worker_handle;
static TickType_t origin;
static unsigned start_call, start_return, start_accepted;
static unsigned callback_tick, callback_in_daemon, callback_count;
static unsigned notify_call, notify_return, notify_accepted;
static unsigned worker_call, worker_return, worker_value, worker_complete, worker_sum;
static unsigned background_start, background_end, background_iterations, background_reached;
static volatile unsigned callback_busy, callback_overflow, worker_done, background_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void on_expiry(TimerHandle_t timer)
{
    callback_busy = 1;
    TimerId *id = pvTimerGetTimerID(timer);
    configASSERT(id == &timer_id);
    if (callback_count != 0) {
        callback_overflow = 1;
        callback_busy = 0;
        return;
    }
    callback_tick = xTaskGetTickCount();
    callback_in_daemon = xTaskGetCurrentTaskHandle() == daemon_handle;
    lab_event(154, id->id, callback_tick, callback_in_daemon);
    /* Ordinary task-context notification, not an interrupt API.
       The callback does not wait or perform the worker's work. */
    notify_call = xTaskGetTickCount();
    lab_event(157, 2, notify_call, 1);
    BaseType_t result = xTaskNotifyGive(worker_handle);
    notify_return = xTaskGetTickCount();
    notify_accepted = result == pdPASS;
    lab_event(158, 2, notify_return, notify_accepted);
    callback_count = 1;
    callback_busy = 0;
}

static unsigned mark(unsigned tag, unsigned phase)
{
    unsigned tick = xTaskGetTickCount();
    lab_event(157, tag, tick, phase);
    return tick;
}

static void deferred_worker(void *parameter)
{
    (void)parameter;
    worker_call = mark(4, 1);
    worker_value = ulTaskNotifyTake(pdTRUE, 10);
    worker_return = xTaskGetTickCount();
    lab_event(158, 4, worker_return, worker_value);
    if (worker_value != 0) {
        /* A small local example of application work outside the daemon. */
        unsigned sum = 0;
        for (unsigned n = 1; n <= 4; ++n) sum += n;
        worker_sum = sum;
        worker_complete = mark(4, 2);
    }
    worker_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void background(void *parameter)
{
    (void)parameter;
    wait_until(1);
    background_start = mark(3, 1);
    /* Synthetic eligible work bounded by both a tick target and a finite
       iteration limit. This is not a physical CPU-demand measurement. */
    unsigned n = 0;
    while (n < BACKGROUND_ITERATION_LIMIT &&
           xTaskGetTickCount() < origin + BACKGROUND_END_TICK)
        ++n;
    background_end = mark(3, 2);
    background_iterations = n;
    background_reached = n < BACKGROUND_ITERATION_LIMIT && background_end >= origin + BACKGROUND_END_TICK;
    lab_event(159, 3, background_iterations, background_reached);
    background_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void reporter(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    daemon_handle = xTimerGetTimerDaemonTaskHandle();
    configASSERT(daemon_handle != NULL);
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    lab_event(40, (unsigned)daemon_handle, 2, 0);
    unsigned initial = xTimerIsTimerActive(timer_handle) != pdFALSE;
    lab_event(155, 1, xTaskGetTickCount(), initial);

    start_call = xTaskGetTickCount();
    lab_event(156, 1, start_call, 3);
    lab_event(152, 101, start_call, 100);
    BaseType_t result = xTimerStart(timer_handle, 0);
    start_return = xTaskGetTickCount();
    start_accepted = result == pdPASS;
    lab_event(153, 101, start_return, start_accepted);
    wait_until(CAPTURE_TICKS);
    unsigned final = xTimerIsTimerActive(timer_handle) != pdFALSE;
    lab_event(155, 1, xTaskGetTickCount(), final);
    if (!worker_done || !background_done || final || callback_busy) {
        puts("Capture incomplete: workers or inactive timer not confirmed.");
        configASSERT(0);
    }
    unsigned horizon = xTaskGetTickCount();
    unsigned nominal = start_call + 3;
    lab_trace_seal(horizon);

    printf("Timer service priority: %u; command queue length: %u\n",
           (unsigned)configTIMER_TASK_PRIORITY, (unsigned)configTIMER_QUEUE_LENGTH);
    printf("Start: call %u, return %u; %s; nominal target %u\n",
           start_call, start_return, start_accepted ? "accepted" : "failed", nominal);
    printf("Background: start %u, end %u; target reached %u\n",
           background_start, background_end, background_reached);
    if (callback_count) {
        printf("Callback: tick %u; context %s\n", callback_tick,
               callback_in_daemon ? "daemon" : "not daemon");
        if (callback_tick >= nominal)
            printf("Observed callback lateness: %u ticks\n", callback_tick - nominal);
        printf("Callback notify: call %u, return %u; %s\n",
               notify_call, notify_return, notify_accepted ? "accepted" : "failed");
    } else puts("No callback observed.");
    printf("Worker take: call %u, return %u; returned count %u\n",
           worker_call, worker_return, worker_value);
    if (worker_value) {
        printf("Worker complete: tick %u; local sum %u\n", worker_complete, worker_sum);
        if (callback_count && worker_complete >= callback_tick)
            printf("Callback-to-worker completion: %u ticks\n", worker_complete - callback_tick);
    } else puts("No deferred work performed.");
    printf("Timer active at final sample: %u\n", final);
    printf("Capture ended at tick %u\n", horizon);
    unsigned complete = !initial && start_accepted && background_reached &&
        callback_count == 1 && !callback_overflow && callback_in_daemon &&
        notify_accepted && worker_value == 1 && callback_tick >= nominal &&
        worker_complete >= callback_tick;
    if (!complete) puts("Capture incomplete: bounded notification or timer protocol not confirmed.");
    configASSERT(complete);
    lab_event(100, start_accepted, callback_count, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t background_handle, reporter_handle;
    configASSERT(BACKGROUND_END_TICK >= 2 && BACKGROUND_END_TICK <= 6);
    configASSERT(BACKGROUND_ITERATION_LIMIT == 2000000 && CAPTURE_TICKS == 12);
    timer_handle = xTimerCreate("Once", 3, pdFALSE, &timer_id, on_expiry);
    configASSERT(timer_handle != NULL);
    lab_event(150, 0, configTIMER_TASK_PRIORITY, configTIMER_QUEUE_LENGTH);
    lab_event(151, 1, 3, 0);
    configASSERT(xTaskCreate(deferred_worker, "Worker", 256, NULL, 1, &worker_handle) == pdPASS);
    configASSERT(xTaskCreate(background, "Background", 256, NULL, 2, &background_handle) == pdPASS);
    configASSERT(xTaskCreate(reporter, "Reporter", 320, NULL, 4, &reporter_handle) == pdPASS);
    lab_event(40, (unsigned)reporter_handle, 1, 0);
    lab_event(40, (unsigned)background_handle, 3, 0);
    lab_event(40, (unsigned)worker_handle, 4, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
