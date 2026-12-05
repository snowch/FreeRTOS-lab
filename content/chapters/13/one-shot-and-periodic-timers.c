#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "timers.h"

#define REPEATING_PERIOD 2
#define REPEATING_AUTO_RELOAD 1
#define STOP_TICK 7
#define STOP_CONFIRM_TICKS 3
#define CALLBACK_LIMIT 8

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned id, period, auto_reload;
    TimerHandle_t handle;
} TimerSpec;

typedef struct {
    unsigned call, returned, accepted;
} Command;

typedef struct {
    unsigned id, tick, in_daemon;
} Invocation;

/* Each timer's ID is an address of an object with program lifetime. */
static TimerSpec timers[2] = {{1, 3, 0, NULL},
                              {2, REPEATING_PERIOD, REPEATING_AUTO_RELOAD, NULL}};
static TaskHandle_t daemon_handle;
static TickType_t origin;
static Command commands[2][2]; /* Start, then Stop for each timer. */
static Invocation callbacks[2 * CALLBACK_LIMIT];
static unsigned counts[2], callback_count;
static volatile unsigned callback_busy, log_overflow;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void on_expiry(TimerHandle_t timer)
{
    callback_busy = 1;
    TimerSpec *spec = pvTimerGetTimerID(timer);
    configASSERT(spec == &timers[0] || spec == &timers[1]);
    unsigned index = spec->id - 1;
    /* Short bounded record; no delay, blocking operation or console output. */
    if (counts[index] < CALLBACK_LIMIT && callback_count < 2 * CALLBACK_LIMIT) {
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

static void command(unsigned index, unsigned stop)
{
    TimerSpec *spec = &timers[index];
    Command *r = &commands[index][stop];
    unsigned id = spec->id * 100 + 1 + stop;
    r->call = xTaskGetTickCount();
    if (!stop) lab_event(156, spec->id, r->call, spec->period);
    lab_event(152, id, r->call, stop ? 200 : 100);
    BaseType_t result;
    if (stop) result = xTimerStop(spec->handle, 0);
    else result = xTimerStart(spec->handle, 0);
    r->returned = xTaskGetTickCount();
    r->accepted = result == pdPASS;
    lab_event(153, id, r->returned, r->accepted);
}

static void sample_active(unsigned values[2])
{
    for (unsigned i = 0; i < 2; ++i) {
        values[i] = xTimerIsTimerActive(timers[i].handle) != pdFALSE;
        unsigned tick = xTaskGetTickCount();
        lab_event(155, timers[i].id, tick, values[i]);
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

    unsigned initial[2], final[2];
    sample_active(initial);
    for (unsigned i = 0; i < 2; ++i) command(i, 0);
    wait_until(STOP_TICK);
    /* Submit both stops even if a one-shot timer is already inactive. */
    for (unsigned i = 0; i < 2; ++i) command(i, 1);

    /* Accepted stop commands still need service. Give the daemon a turn
       and poll actual activity with a finite confirmation budget. */
    wait_until(STOP_TICK + 1);
    while ((xTimerIsTimerActive(timers[0].handle) ||
            xTimerIsTimerActive(timers[1].handle) || callback_busy) &&
           xTaskGetTickCount() < origin + STOP_TICK + STOP_CONFIRM_TICKS)
        vTaskDelay(1);
    sample_active(final);
    unsigned horizon = xTaskGetTickCount();
    if (final[0] || final[1] || callback_busy) {
        puts("Capture incomplete: both timers were not confirmed inactive.");
        configASSERT(0);
    }
    lab_trace_seal(horizon);

    printf("Timer service priority: %u; command queue length: %u\n",
           (unsigned)configTIMER_TASK_PRIORITY, (unsigned)configTIMER_QUEUE_LENGTH);
    printf("Timer 1: one-shot; period 3 ticks\n");
    printf("Timer 2: %s; period %u ticks\n",
           REPEATING_AUTO_RELOAD ? "auto-reload" : "one-shot", (unsigned)REPEATING_PERIOD);
    unsigned accepted = 0, complete = !log_overflow;
    for (unsigned i = 0; i < 2; ++i) {
        Command *r = &commands[i][0];
        printf("Timer %u Start: call %u, return %u; %s; nominal first target %u\n",
               i + 1, r->call, r->returned, r->accepted ? "accepted" : "failed",
               r->call + timers[i].period);
        accepted += r->accepted;
        complete = complete && r->accepted && !initial[i];
    }
    for (unsigned i = 0; i < callback_count; ++i) {
        const Invocation *r = &callbacks[i];
        printf("Callback %u: timer %u; tick %u; context %s\n",
               i + 1, r->id, r->tick, r->in_daemon ? "daemon" : "not daemon");
        complete = complete && r->in_daemon;
    }
    for (unsigned i = 0; i < 2; ++i) {
        Command *r = &commands[i][1];
        printf("Timer %u Stop: call %u, return %u; %s\n", i + 1,
               r->call, r->returned, r->accepted ? "accepted" : "failed");
        printf("Timer %u callbacks: %u; active at final sample: %u\n",
               i + 1, counts[i], final[i]);
        complete = complete && r->accepted && counts[i] > 0 &&
                   (timers[i].auto_reload || counts[i] == 1);
    }
    printf("Capture ended at tick %u\n", horizon);
    if (!complete) puts("Capture incomplete: command, callback, context or log evidence did not match.");
    configASSERT(complete);
    lab_event(100, accepted, callback_count, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t reporter_handle;
    configASSERT(REPEATING_PERIOD >= 2 && REPEATING_PERIOD <= 3);
    configASSERT(REPEATING_AUTO_RELOAD == 0 || REPEATING_AUTO_RELOAD == 1);
    configASSERT(STOP_TICK == 7 && STOP_CONFIRM_TICKS == 3 && CALLBACK_LIMIT == 8);
    lab_event(150, 0, configTIMER_TASK_PRIORITY, configTIMER_QUEUE_LENGTH);
    for (unsigned i = 0; i < 2; ++i) {
        TimerSpec *spec = &timers[i];
        spec->handle = xTimerCreate(i == 0 ? "Once" : "Repeat",
                                   spec->period, spec->auto_reload, spec, on_expiry);
        configASSERT(spec->handle != NULL);
        lab_event(151, spec->id, spec->period, spec->auto_reload);
    }
    configASSERT(xTaskCreate(reporter, "Reporter", 320, NULL, 4, &reporter_handle) == pdPASS);
    lab_event(40, (unsigned)reporter_handle, 1, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
