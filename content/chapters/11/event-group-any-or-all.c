#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "event_groups.h"

#define BIT_SAMPLE 1
#define BIT_STORAGE_READY 2
#define WAIT_ALL 1
#define CLEAR_ON_EXIT 1
#define WAIT_TICKS 5
#define CAPTURE_TICKS 6

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned call, returned, offered, snapshot, sampled_tick, sampled;
} SetReport;

typedef struct {
    unsigned call, returned, snapshot, matched;
} WaitReport;

typedef struct {
    unsigned tick, bits;
    eTaskState state;
} Sample;

static EventGroupHandle_t conditions;
static TaskHandle_t waiter_handle, setter_handle;
static TickType_t origin;
static SetReport sets[3];
static WaitReport wait_report;
static Sample samples[2];
static volatile unsigned waiter_done, setter_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void waiter(void *parameter)
{
    (void)parameter;
    const EventBits_t requested = BIT_SAMPLE | BIT_STORAGE_READY;
    lab_event(113, 101, requested, CLEAR_ON_EXIT + 2 * WAIT_ALL);
    wait_report.call = xTaskGetTickCount();
    lab_event(111, 101, wait_report.call, 400 + WAIT_TICKS);
    EventBits_t snapshot = xEventGroupWaitBits(conditions, requested,
                                              CLEAR_ON_EXIT, WAIT_ALL, WAIT_TICKS);
    wait_report.returned = xTaskGetTickCount();
    wait_report.snapshot = snapshot;
    lab_event(112, 101, wait_report.returned, snapshot);
    /* A wait returns flags, not a pdPASS status. Test the requested condition. */
    EventBits_t matched = snapshot & requested;
    wait_report.matched = WAIT_ALL ? matched == requested : matched != 0;
    waiter_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void set_bits(unsigned index, EventBits_t bits)
{
    SetReport *r = &sets[index];
    unsigned id = 201 + index;
    r->offered = bits;
    lab_event(113, id, bits, 0);
    r->call = xTaskGetTickCount();
    lab_event(111, id, r->call, 200);
    r->snapshot = xEventGroupSetBits(conditions, bits);
    r->returned = xTaskGetTickCount();
    lab_event(112, id, r->returned, r->snapshot);
    /* The set operation may clear matching waiters' requested bits before
       returning. A woken task may run before this later sample. */
    r->sampled = xEventGroupGetBits(conditions);
    r->sampled_tick = xTaskGetTickCount();
    lab_event(115, id, r->sampled_tick, r->sampled);
}

static void setter(void *parameter)
{
    (void)parameter;
    wait_until(2);
    set_bits(0, BIT_SAMPLE);
    wait_until(3);
    set_bits(1, BIT_SAMPLE);
    wait_until(4);
    set_bits(2, BIT_STORAGE_READY);
    setter_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void observe(Sample *s)
{
    s->state = eTaskGetState(waiter_handle);
    s->bits = xEventGroupGetBits(conditions);
    s->tick = xTaskGetTickCount();
    lab_event(61, (unsigned)waiter_handle, s->tick, (unsigned)s->state);
    lab_event(115, 0, s->tick, s->bits);
}

static const char *state_name(eTaskState state)
{
    switch (state) {
        case eReady: return "Ready";
        case eBlocked: return "Blocked";
        case eRunning: return "Running";
        case eSuspended: return "Suspended";
        default: return "Other";
    }
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    unsigned initial = xEventGroupGetBits(conditions);
    configASSERT(initial == 0);
    lab_event(115, 0, origin, initial);
    wait_until(1);
    observe(&samples[0]);
    wait_until(CAPTURE_TICKS);
    configASSERT(waiter_done && setter_done);
    observe(&samples[1]);
    unsigned horizon = samples[1].tick;
    lab_trace_seal(horizon);

    printf("Wait for %s of mask 3; clear on exit: %u; wait budget: %u ticks\n",
           WAIT_ALL ? "ALL" : "ANY", (unsigned)CLEAR_ON_EXIT, (unsigned)WAIT_TICKS);
    printf("Initial group bits: %u\n", initial);
    for (unsigned i = 0; i < 2; ++i)
        printf("Observer tick %u: Waiter %s; group bits %u\n",
               samples[i].tick, state_name(samples[i].state), samples[i].bits);
    for (unsigned i = 0; i < 3; ++i)
        printf("Set %u: call %u, return %u; offered mask %u; returned mask %u; sampled group bits %u\n",
               i + 1, sets[i].call, sets[i].returned, sets[i].offered, sets[i].snapshot, sets[i].sampled);
    printf("Wait: call %u, return %u; returned mask %u; %s\n",
           wait_report.call, wait_report.returned, wait_report.snapshot,
           wait_report.matched ? "condition met" : "condition not met");
    printf("Final group bits: %u\n", samples[1].bits);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, 4, wait_report.matched, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t observer_handle;
    configASSERT(BIT_SAMPLE == 1 && BIT_STORAGE_READY == 2);
    configASSERT(WAIT_ALL == 0 || WAIT_ALL == 1);
    configASSERT(CLEAR_ON_EXIT == 0 || CLEAR_ON_EXIT == 1);
    configASSERT(WAIT_TICKS >= 3 && WAIT_TICKS <= 5);
    configASSERT(CAPTURE_TICKS == 6);
    conditions = xEventGroupCreate();
    configASSERT(conditions != NULL);
    configASSERT(xTaskCreate(waiter, "Waiter", 256, NULL, 3, &waiter_handle) == pdPASS);
    configASSERT(xTaskCreate(setter, "Setter", 256, NULL, 2, &setter_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)waiter_handle, 1, 0);
    lab_event(40, (unsigned)setter_handle, 2, 0);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
