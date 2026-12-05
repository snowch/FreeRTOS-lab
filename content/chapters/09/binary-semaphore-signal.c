#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

#define LAST_GIVE_TICK 4
#define LAST_TAKE_WAIT 2
#define CAPTURE_TICKS 10

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned call, returned, success, sampled_tick, count;
} Operation;

typedef struct {
    unsigned tick, count;
    eTaskState receiver;
} Sample;

static SemaphoreHandle_t signal;
static TaskHandle_t receiver_handle, signaller_handle;
static TickType_t origin;
static Operation takes[3], gives[3];
static Sample samples[3];
static volatile unsigned receiver_done, signaller_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

/* Caller-owned records distinguish the API return from the later count sample. */
static BaseType_t semaphore_call(Operation *r, unsigned id, unsigned give, TickType_t wait)
{
    r->call = xTaskGetTickCount();
    lab_event(82, id, r->call, (give ? 100 : 200) + wait);
    BaseType_t result = give ? xSemaphoreGive(signal) : xSemaphoreTake(signal, wait);
    r->returned = xTaskGetTickCount();
    r->success = result == pdPASS;
    lab_event(83, id, r->returned, r->success);
    r->count = uxSemaphoreGetCount(signal);
    r->sampled_tick = xTaskGetTickCount();
    lab_event(85, id, r->sampled_tick, r->count);
    return result;
}

static void receiver(void *parameter)
{
    (void)parameter;
    semaphore_call(&takes[0], 101, 0, 4);
    wait_until(6); /* Deliberately postpone taking the next stored signal. */
    semaphore_call(&takes[1], 102, 0, 0);
    semaphore_call(&takes[2], 103, 0, LAST_TAKE_WAIT);
    receiver_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void signaller(void *parameter)
{
    (void)parameter;
    wait_until(2);
    semaphore_call(&gives[0], 201, 1, 0);
    wait_until(3);
    semaphore_call(&gives[1], 202, 1, 0);
    wait_until(LAST_GIVE_TICK);
    semaphore_call(&gives[2], 203, 1, 0);
    signaller_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void observe(Sample *s)
{
    s->receiver = eTaskGetState(receiver_handle);
    s->count = uxSemaphoreGetCount(signal);
    s->tick = xTaskGetTickCount();
    lab_event(61, (unsigned)receiver_handle, s->tick, (unsigned)s->receiver);
    lab_event(88, 0, s->tick, s->count);
}

static const char *state_name(eTaskState state)
{
    switch (state) {
        case eBlocked: return "Blocked";
        case eReady: return "Ready";
        case eRunning: return "Running";
        case eSuspended: return "Suspended";
        default: return "Other";
    }
}

static void print_operation(const char *name, unsigned ordinal, const Operation *r)
{
    printf("%s %u: call %u, return %u; ", name, ordinal, r->call, r->returned);
    printf("elapsed %u; %s; sampled count %u\n", r->returned - r->call,
           r->success ? "success" : "failure", r->count);
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    unsigned initial = uxSemaphoreGetCount(signal);
    configASSERT(initial == 0);
    lab_event(87, 0, origin, 1);
    lab_event(88, 0, origin, initial);
    wait_until(1);
    observe(&samples[0]);
    wait_until(5);
    observe(&samples[1]);
    wait_until(7);
    observe(&samples[2]);
    wait_until(CAPTURE_TICKS);
    configASSERT(receiver_done && signaller_done);
    unsigned accepted = 0, received = 0;
    for (unsigned i = 0; i < 3; ++i) {
        accepted += gives[i].success;
        received += takes[i].success;
    }
    unsigned final = uxSemaphoreGetCount(signal);
    configASSERT(accepted >= received && final == accepted - received && final <= 1);
    unsigned horizon = xTaskGetTickCount();
    lab_event(88, 0, horizon, final);
    lab_trace_seal(horizon);

    printf("Initial binary count: %u\n", initial);
    for (unsigned i = 0; i < 3; ++i) {
        printf("Observer tick %u: Receiver %s; count %u\n", samples[i].tick,
               state_name(samples[i].receiver), samples[i].count);
    }
    for (unsigned i = 0; i < 3; ++i) print_operation("Give", i + 1, &gives[i]);
    for (unsigned i = 0; i < 3; ++i) print_operation("Take", i + 1, &takes[i]);
    printf("Gives accepted: %u / 3; Takes successful: %u / 3\n", accepted, received);
    printf("Rejected gives: %u; Failed takes: %u\n", 3 - accepted, 3 - received);
    printf("Final binary count: %u\n", final);
    lab_event(100, 6, accepted + received, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t observer_handle;
    configASSERT(LAST_GIVE_TICK >= 4 && LAST_GIVE_TICK <= 7);
    configASSERT(LAST_TAKE_WAIT >= 1 && LAST_TAKE_WAIT <= 2);
    configASSERT(CAPTURE_TICKS >= 10 && CAPTURE_TICKS <= 14);
    signal = xSemaphoreCreateBinary();
    configASSERT(signal != NULL);
    configASSERT(xTaskCreate(receiver, "Receiver", 256, NULL, 3, &receiver_handle) == pdPASS);
    configASSERT(xTaskCreate(signaller, "Signaller", 256, NULL, 2, &signaller_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)receiver_handle, 1, 0);
    lab_event(40, (unsigned)signaller_handle, 2, 0);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
