#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

#define POOL_CAPACITY 2
#define TAKE_WAIT_TICKS 3
#define SERVICE_A 4
#define SERVICE_B 6
#define SERVICE_C 2
#define CAPTURE_TICKS 12

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned call, returned, success, sampled_tick, count;
} Operation;

typedef struct {
    unsigned tick, count;
    eTaskState worker_c;
} Sample;

typedef struct {
    unsigned id, service;
} Worker;

static const Worker workers[3] = {{1, SERVICE_A}, {2, SERVICE_B}, {3, SERVICE_C}};
static SemaphoreHandle_t permits;
static TaskHandle_t handles[3];
static TickType_t origin;
static Operation taken[3], returned[3];
static Sample samples[2];
static volatile unsigned done[3];

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static BaseType_t semaphore_call(Operation *r, unsigned id, unsigned give, TickType_t wait)
{
    r->call = xTaskGetTickCount();
    lab_event(82, id, r->call, (give ? 100 : 200) + wait);
    BaseType_t result = give ? xSemaphoreGive(permits) : xSemaphoreTake(permits, wait);
    r->returned = xTaskGetTickCount();
    r->success = result == pdPASS;
    lab_event(83, id, r->returned, r->success);
    r->count = uxSemaphoreGetCount(permits);
    r->sampled_tick = xTaskGetTickCount();
    lab_event(85, id, r->sampled_tick, r->count);
    return result;
}

static void worker(void *parameter)
{
    const Worker *self = parameter;
    unsigned index = self->id - 1;
    unsigned operation = self->id * 100;
    /* Only successful acquisition permits simulated resource use and return. */
    if (semaphore_call(&taken[index], operation + 1, 0, TAKE_WAIT_TICKS) == pdPASS) {
        vTaskDelay(self->service);
        configASSERT(semaphore_call(&returned[index], operation + 2, 1, 0) == pdPASS);
    }
    done[index] = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void observe(Sample *s)
{
    s->worker_c = eTaskGetState(handles[2]);
    s->count = uxSemaphoreGetCount(permits);
    s->tick = xTaskGetTickCount();
    lab_event(61, (unsigned)handles[2], s->tick, (unsigned)s->worker_c);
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

static void print_operation(const char *name, const char *operation, const Operation *r)
{
    printf("%s %s: call %u, return %u; ", name, operation, r->call, r->returned);
    printf("elapsed %u; %s; sampled count %u\n", r->returned - r->call,
           r->success ? "success" : "failure", r->count);
}

static void observer(void *parameter)
{
    (void)parameter;
    const char *names[] = {"A", "B", "C"};
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    unsigned initial = uxSemaphoreGetCount(permits);
    configASSERT(initial == POOL_CAPACITY);
    lab_event(87, 0, origin, POOL_CAPACITY);
    lab_event(88, 0, origin, initial);
    wait_until(1);
    observe(&samples[0]);
    wait_until(5);
    observe(&samples[1]);
    wait_until(CAPTURE_TICKS);
    unsigned served = 0, restored = 0;
    for (unsigned i = 0; i < 3; ++i) {
        configASSERT(done[i]);
        served += taken[i].success;
        /* Never inspect an unattempted return record as an operation. */
        if (taken[i].success) restored += returned[i].success;
    }
    unsigned final = uxSemaphoreGetCount(permits);
    configASSERT(served == restored && final == POOL_CAPACITY);
    unsigned horizon = xTaskGetTickCount();
    lab_event(88, 0, horizon, final);
    lab_trace_seal(horizon);

    printf("Permit capacity: %u; initial available: %u\n", (unsigned)POOL_CAPACITY, initial);
    for (unsigned i = 0; i < 2; ++i)
        printf("Observer tick %u: C %s; available %u\n", samples[i].tick,
               state_name(samples[i].worker_c), samples[i].count);
    for (unsigned i = 0; i < 3; ++i) {
        print_operation(names[i], "Take", &taken[i]);
        if (taken[i].success) print_operation(names[i], "Give", &returned[i]);
        else printf("%s did not acquire a permit; no Give attempted\n", names[i]);
    }
    printf("Workers served: %u / 3; permits returned: %u\n", served, restored);
    printf("Final available permits: %u\n", final);
    lab_event(100, 3 + served, served + restored, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t observer_handle;
    const char *names[] = {"A", "B", "C"};
    configASSERT(POOL_CAPACITY >= 2 && POOL_CAPACITY <= 3);
    configASSERT(TAKE_WAIT_TICKS >= 1 && TAKE_WAIT_TICKS <= 5);
    configASSERT(SERVICE_A >= 2 && SERVICE_A <= 4);
    configASSERT(SERVICE_B >= 4 && SERVICE_B <= 6);
    configASSERT(SERVICE_C >= 1 && SERVICE_C <= 3);
    configASSERT(CAPTURE_TICKS >= 10 && CAPTURE_TICKS <= 16);
    permits = xSemaphoreCreateCounting(POOL_CAPACITY, POOL_CAPACITY);
    configASSERT(permits != NULL);
    for (unsigned i = 0; i < 3; ++i) {
        configASSERT(xTaskCreate(worker, names[i], 256, (void *)&workers[i], 3 - i, &handles[i]) == pdPASS);
        lab_event(40, (unsigned)handles[i], i + 1, 0);
    }
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)observer_handle, 4, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
