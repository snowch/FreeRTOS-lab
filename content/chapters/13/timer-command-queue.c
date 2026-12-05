#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "timers.h"

#define START_COUNT 5
#define COMMAND_WAIT_TICKS 0
#define CAPTURE_TICKS 9
#define TIMER_COUNT 5
#define TIMER_PERIOD 3

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned id;
    TimerHandle_t handle;
} TimerSpec;

typedef struct {
    unsigned call, returned, accepted;
} Command;

typedef struct {
    unsigned id, tick, in_daemon;
} Invocation;

/* All five objects exist even if the producer starts only a subset. */
static TimerSpec timers[TIMER_COUNT];
static TaskHandle_t daemon_handle;
static TickType_t origin;
static Command commands[TIMER_COUNT];
static Invocation callbacks[TIMER_COUNT];
static unsigned counts[TIMER_COUNT], callback_count;
static volatile unsigned callback_busy, log_overflow, producer_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void on_expiry(TimerHandle_t timer)
{
    callback_busy = 1;
    TimerSpec *spec = pvTimerGetTimerID(timer);
    unsigned index;
    for (index = 0; index < TIMER_COUNT; ++index)
        if (spec == &timers[index]) break;
    configASSERT(index < TIMER_COUNT);
    /* One bounded log entry per distinct one-shot timer. No blocking or I/O. */
    if (counts[index] == 0 && callback_count < TIMER_COUNT) {
        Invocation *r = &callbacks[callback_count];
        r->id = spec->id;
        r->tick = xTaskGetTickCount();
        r->in_daemon = xTaskGetCurrentTaskHandle() == daemon_handle;
        lab_event(154, r->id, r->tick, r->in_daemon);
        ++counts[index];
        ++callback_count;
    } else log_overflow = 1;
    callback_busy = 0;
}

static void producer(void *parameter)
{
    (void)parameter;
    wait_until(1);
    for (unsigned i = 0; i < START_COUNT; ++i) {
        TimerSpec *spec = &timers[i];
        Command *r = &commands[i];
        unsigned id = spec->id * 100 + 1;
        r->call = xTaskGetTickCount();
        lab_event(156, spec->id, r->call, TIMER_PERIOD);
        lab_event(152, id, r->call, 100 + COMMAND_WAIT_TICKS);
        BaseType_t result = xTimerStart(spec->handle, COMMAND_WAIT_TICKS);
        r->returned = xTaskGetTickCount();
        r->accepted = result == pdPASS;
        lab_event(153, id, r->returned, r->accepted);
        /* A failed request is not assumed to have started its timer.
           No retry in this experiment: each distinct timer is tried once. */
    }
    producer_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void sample_active(unsigned values[TIMER_COUNT])
{
    for (unsigned i = 0; i < TIMER_COUNT; ++i) {
        values[i] = xTimerIsTimerActive(timers[i].handle) != pdFALSE;
        lab_event(155, timers[i].id, xTaskGetTickCount(), values[i]);
    }
}

static void reporter(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    daemon_handle = xTimerGetTimerDaemonTaskHandle();
    configASSERT(daemon_handle != NULL);
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    lab_event(40, (unsigned)daemon_handle, 2, 0);
    unsigned initial[TIMER_COUNT], final[TIMER_COUNT];
    sample_active(initial);
    wait_until(CAPTURE_TICKS);
    sample_active(final);
    unsigned active = 0;
    for (unsigned i = 0; i < TIMER_COUNT; ++i) active += final[i];
    if (!producer_done || active || callback_busy) {
        puts("Capture incomplete: producer or inactive timers not confirmed.");
        configASSERT(0);
    }
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Timer service priority: %u; command queue length: %u\n",
           (unsigned)configTIMER_TASK_PRIORITY, (unsigned)configTIMER_QUEUE_LENGTH);
    printf("One-shot period: %u ticks; attempted starts: %u; command wait: %u ticks\n",
           (unsigned)TIMER_PERIOD, (unsigned)START_COUNT, (unsigned)COMMAND_WAIT_TICKS);
    unsigned accepted = 0, complete = !log_overflow;
    for (unsigned i = 0; i < START_COUNT; ++i) {
        Command *r = &commands[i];
        printf("Timer %u Start: call %u, return %u; %s; nominal first target %u\n",
               i + 1, r->call, r->returned, r->accepted ? "accepted" : "failed",
               r->call + TIMER_PERIOD);
        accepted += r->accepted;
    }
    for (unsigned i = 0; i < callback_count; ++i) {
        const Invocation *r = &callbacks[i];
        printf("Callback %u: timer %u; tick %u; context %s\n",
               i + 1, r->id, r->tick, r->in_daemon ? "daemon" : "not daemon");
        complete = complete && r->in_daemon;
    }
    /* Match actual decisions to actual callbacks, not a hard-coded count
       based on this target's queue capacity or daemon priority. */
    for (unsigned i = 0; i < TIMER_COUNT; ++i) {
        unsigned expected = i < START_COUNT && commands[i].accepted;
        complete = complete && !initial[i] && counts[i] == expected;
        printf("Timer %u: callbacks %u; active at final sample: %u\n",
               i + 1, counts[i], final[i]);
    }
    printf("Accepted starts: %u; failed starts: %u; callbacks: %u\n",
           accepted, START_COUNT - accepted, callback_count);
    printf("Capture ended at tick %u\n", horizon);
    if (!complete) puts("Capture incomplete: accepted start and callback evidence did not match.");
    configASSERT(complete && accepted == callback_count);
    lab_event(100, accepted, callback_count, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t producer_handle, reporter_handle;
    configASSERT(START_COUNT >= 2 && START_COUNT <= 5);
    configASSERT(COMMAND_WAIT_TICKS >= 0 && COMMAND_WAIT_TICKS <= 2);
    configASSERT(CAPTURE_TICKS == 9 && TIMER_COUNT == 5 && TIMER_PERIOD == 3);
    lab_event(150, 0, configTIMER_TASK_PRIORITY, configTIMER_QUEUE_LENGTH);
    for (unsigned i = 0; i < TIMER_COUNT; ++i) {
        timers[i].id = i + 1;
        timers[i].handle = xTimerCreate("Once", TIMER_PERIOD, pdFALSE, &timers[i], on_expiry);
        configASSERT(timers[i].handle != NULL);
        lab_event(151, timers[i].id, TIMER_PERIOD, 0);
    }
    configASSERT(xTaskCreate(producer, "Producer", 256, NULL, 3, &producer_handle) == pdPASS);
    configASSERT(xTaskCreate(reporter, "Reporter", 320, NULL, 4, &reporter_handle) == pdPASS);
    lab_event(40, (unsigned)reporter_handle, 1, 0);
    lab_event(40, (unsigned)producer_handle, 3, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
