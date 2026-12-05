#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

#define QUEUE_DEPTH 2
#define BURST_COUNT 3
#define EVENT_TICK 2
#define BACKGROUND_END_TICK 6
#define CAPTURE_TICKS 10

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned sequence, value;
} Item;

typedef struct {
    unsigned call, returned, success, processed_tick, result;
    Item item;
} ReceiveReport;

typedef struct {
    unsigned tick;
    eTaskState state;
} Sample;

static QueueHandle_t events;
static TaskHandle_t worker_handle;
static volatile TickType_t origin;
/* Each offer status is written only in the ISR, then read by the observer. */
static volatile unsigned armed, injected, injection_tick, wake_flag;
static volatile unsigned offered_sequence[3], offered_value[3], accepted[3];
static ReceiveReport receives[3];
static Sample samples[2];
static unsigned background_start, background_end, background_reached;
static volatile unsigned worker_done, background_done;

void vApplicationTickHook(void)
{
    if (!armed) return;
    TickType_t tick = xTaskGetTickCountFromISR();
    if (tick - origin != EVENT_TICK) return;
    armed = 0;

    BaseType_t woken = pdFALSE;
    lab_event(132, 0, tick, 1);
    /* Deterministic injected burst in ONE real timer-hook invocation.
       Each queue send copies this small by-value record. Never wait/retry
       on a full queue in an ISR; record the rejection and continue. */
    for (unsigned i = 0; i < BURST_COUNT; ++i) {
        Item item = {i + 1, 10 * (i + 1)};
        offered_sequence[i] = item.sequence;
        offered_value[i] = item.value;
        lab_event(133, item.sequence, tick, item.value);
        BaseType_t status = xQueueSendFromISR(events, &item, &woken);
        accepted[i] = status == pdPASS;
        lab_event(134, item.sequence, tick, accepted[i]);
    }
    lab_event(135, 0, tick, woken != pdFALSE);
    lab_event(132, 0, tick, 2);
    injection_tick = tick;
    wake_flag = woken != pdFALSE;
    injected = 1;
    /* One accumulated flag, not one dispatch per item. The timer handler
       processes the kernel's pending decision; do not yield again here. */
}

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void worker(void *parameter)
{
    (void)parameter;
    for (unsigned i = 0; i < 3; ++i) {
        ReceiveReport *r = &receives[i];
        unsigned id = i + 1;
        /* Keep the first receive blocked past the injection tick. If it
           expired at tick 2, the tick handler could make Worker ready
           before the hook sends. Later receives use the shorter wait. */
        TickType_t wait = i == 0 ? 3 : 2;
        r->call = xTaskGetTickCount();
        lab_event(136, id, r->call, wait);
        r->success = xQueueReceive(events, &r->item, wait) == pdPASS;
        r->returned = xTaskGetTickCount();
        lab_event(137, id, r->returned, r->success);
        if (r->success) {
            lab_event(138, id, r->item.sequence, r->item.value);
            r->result = r->item.value + 100;
            r->processed_tick = xTaskGetTickCount();
            lab_event(139, id, r->processed_tick, r->result);
        }
        /* On failure, the output field is not a received item. */
    }
    worker_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void background(void *parameter)
{
    (void)parameter;
    wait_until(1);
    background_start = xTaskGetTickCount();
    lab_event(140, 2, background_start, 1);
    unsigned iterations;
    for (iterations = 0; iterations < 1000000; ++iterations) {
        if (xTaskGetTickCount() >= origin + BACKGROUND_END_TICK) break;
    }
    background_end = xTaskGetTickCount();
    /* Only an in-loop successful tick test exits before the ceiling. */
    background_reached = iterations < 1000000;
    lab_event(140, 2, background_end, 2);
    lab_event(141, 2, iterations, background_reached);
    background_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static const char *state_name(eTaskState state)
{
    switch (state) {
        case eReady: return "Ready";
        case eRunning: return "Running";
        case eBlocked: return "Blocked";
        case eSuspended: return "Suspended";
        default: return "Other";
    }
}

static void observe(Sample *s)
{
    s->state = eTaskGetState(worker_handle);
    s->tick = xTaskGetTickCount();
    lab_event(61, (unsigned)worker_handle, s->tick, (unsigned)s->state);
}

static void observer(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    taskENTER_CRITICAL();
    origin = xTaskGetTickCount();
    armed = 1;
    taskEXIT_CRITICAL();
    wait_until(1);
    observe(&samples[0]);
    wait_until(3);
    observe(&samples[1]);
    wait_until(CAPTURE_TICKS);
    configASSERT(worker_done && background_done && injected);
    unsigned offered_ok = 0, processed = 0;
    for (unsigned i = 0; i < BURST_COUNT; ++i) offered_ok += accepted[i];
    for (unsigned i = 0; i < 3; ++i) processed += receives[i].success;
    unsigned final = uxQueueMessagesWaiting(events);
    configASSERT(offered_ok >= processed && final == offered_ok - processed);
    unsigned horizon = xTaskGetTickCount();
    lab_event(143, 0, horizon, final);
    lab_trace_seal(horizon);

    printf("Fixture: timer tick hook; event offset %u; queue depth %u; burst %u\n",
           (unsigned)EVENT_TICK, (unsigned)QUEUE_DEPTH, (unsigned)BURST_COUNT);
    for (unsigned i = 0; i < 2; ++i)
        printf("Observer tick %u: Worker %s\n", samples[i].tick, state_name(samples[i].state));
    printf("Hook: injection tick %u; higher-priority-task-woken %u\n", injection_tick, wake_flag);
    for (unsigned i = 0; i < BURST_COUNT; ++i)
        printf("Send %u: sequence %u; value %u; %s\n", i + 1, offered_sequence[i], offered_value[i],
               accepted[i] ? "accepted" : "rejected");
    for (unsigned i = 0; i < 3; ++i) {
        ReceiveReport *r = &receives[i];
        printf("Receive %u: call %u, return %u; ", i + 1, r->call, r->returned);
        if (r->success)
            printf("sequence %u; value %u; processed %u at tick %u\n",
                   r->item.sequence, r->item.value, r->result, r->processed_tick);
        else
            puts("failure; no item processed");
    }
    printf("Offered: %u; accepted: %u; rejected: %u\n",
           (unsigned)BURST_COUNT, offered_ok, BURST_COUNT - offered_ok);
    printf("Successful receives: %u / 3; processed: %u\n", processed, processed);
    printf("Final queue count: %u\n", final);
    printf("Background: start %u, end %u; target reached %s\n",
           background_start, background_end, background_reached ? "yes" : "no");
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, offered_ok, processed, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t background_handle, observer_handle;
    configASSERT(QUEUE_DEPTH >= 1 && QUEUE_DEPTH <= 3);
    configASSERT(BURST_COUNT >= 1 && BURST_COUNT <= 3);
    configASSERT(EVENT_TICK == 2 && BACKGROUND_END_TICK == 6 && CAPTURE_TICKS == 10);
    events = xQueueCreate(QUEUE_DEPTH, sizeof(Item));
    configASSERT(events != NULL);
    configASSERT(xTaskCreate(worker, "Worker", 256, NULL, 3, &worker_handle) == pdPASS);
    configASSERT(xTaskCreate(background, "Background", 256, NULL, 2, &background_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 320, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)worker_handle, 1, 0);
    lab_event(40, (unsigned)background_handle, 2, 0);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    lab_event(130, 1, EVENT_TICK, BACKGROUND_END_TICK);
    lab_event(131, 0, 3, CAPTURE_TICKS);
    lab_event(142, 0, QUEUE_DEPTH, BURST_COUNT);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}
