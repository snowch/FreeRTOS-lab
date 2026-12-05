#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

#define QUEUE_DEPTH 2
#define SEND_WAIT_TICKS 0
#define PRODUCER_GAP 1
#define CONSUMER_GAP 3
#define CAPTURE_TICKS 20
#define ITEMS 6

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned call, returned, result, item, count, sampled;
} Observation;

static QueueHandle_t queue;
static TaskHandle_t producer_handle;
static TickType_t origin;
static Observation offered[ITEMS], consumed[10];
static unsigned receive_count;
static volatile unsigned producer_done, consumer_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void record_send(Observation *r, unsigned id, unsigned item)
{
    r->item = item;
    r->call = xTaskGetTickCount();
    lab_event(82, id, r->call, 100 + SEND_WAIT_TICKS);
    lab_event(84, id, item, item);
    BaseType_t result = xQueueSend(queue, &item, SEND_WAIT_TICKS);
    r->returned = xTaskGetTickCount();
    r->result = result == pdPASS;
    lab_event(83, id, r->returned, r->result);
    r->count = uxQueueMessagesWaiting(queue);
    r->sampled = xTaskGetTickCount();
    lab_event(85, id, r->sampled, r->count);
}

static void producer(void *parameter)
{
    (void)parameter;
    for (unsigned i = 0; i < ITEMS; ++i) {
        record_send(&offered[i], 101 + i, i + 1);
        /* Explicit loss policy: if the call failed, drop this offered item. */
        if (i + 1 < ITEMS) vTaskDelay(PRODUCER_GAP);
    }
    producer_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void consumer(void *parameter)
{
    (void)parameter;
    /* Process at most one item per service opportunity, without waiting. */
    for (unsigned offset = 0; offset <= 18; offset += CONSUMER_GAP) {
        wait_until(offset);
        configASSERT(receive_count < 10);
        unsigned id = 201 + receive_count;
        Observation *r = &consumed[receive_count++];
        unsigned item;
        r->call = xTaskGetTickCount();
        lab_event(82, id, r->call, 200);
        BaseType_t result = xQueueReceive(queue, &item, 0);
        r->returned = xTaskGetTickCount();
        r->result = result == pdPASS;
        lab_event(83, id, r->returned, r->result);
        if (result == pdPASS) {
            r->item = item;
            lab_event(84, id, item, item);
        }
        r->count = uxQueueMessagesWaiting(queue);
        r->sampled = xTaskGetTickCount();
        lab_event(85, id, r->sampled, r->count);
    }
    consumer_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    lab_event(87, 0, origin, QUEUE_DEPTH);
    lab_event(88, 0, origin, uxQueueMessagesWaiting(queue));
    wait_until(5);
    eTaskState state = eTaskGetState(producer_handle);
    unsigned sample_count = uxQueueMessagesWaiting(queue);
    unsigned sample_tick = xTaskGetTickCount();
    lab_event(61, (unsigned)producer_handle, sample_tick, (unsigned)state);
    lab_event(88, 0, sample_tick, sample_count);
    wait_until(CAPTURE_TICKS);
    configASSERT(producer_done && consumer_done);

    unsigned remaining = uxQueueMessagesWaiting(queue);
    lab_event(88, 0, xTaskGetTickCount(), remaining);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    unsigned accepted = 0, delivered = 0;
    printf("Queue depth %u; send wait %u ticks\n",
           (unsigned)QUEUE_DEPTH, (unsigned)SEND_WAIT_TICKS);
    printf("Observer tick %u: producer %s; count %u\n",
           sample_tick, state == eBlocked ? "Blocked" :
           state == eReady ? "Ready" : state == eRunning ? "Running" : "Other",
           sample_count);
    for (unsigned i = 0; i < ITEMS; ++i) {
        const Observation *r = &offered[i];
        printf("Offer %u: call %u, return %u; ", r->item, r->call, r->returned);
        printf("elapsed %u; %s; sampled count %u\n",
               r->returned - r->call, r->result ? "accepted" : "dropped", r->count);
        accepted += r->result;
    }
    for (unsigned i = 0; i < receive_count; ++i) {
        const Observation *r = &consumed[i];
        printf("Service %u at tick %u: ", i + 1, r->call);
        if (r->result) printf("received item %u; ", r->item);
        else printf("empty; ");
        printf("sampled count %u\n", r->count);
        delivered += r->result;
    }
    printf("Offered %u; accepted %u; dropped %u\n",
           (unsigned)ITEMS, accepted, ITEMS - accepted);
    printf("Delivered %u; final queue count sample %u\n", delivered, remaining);
    lab_event(100, ITEMS + receive_count, accepted + delivered, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t consumer_handle, observer_handle;
    configASSERT(ITEMS == 6 && CAPTURE_TICKS >= 20 && CAPTURE_TICKS <= 25);
    configASSERT(QUEUE_DEPTH >= 1 && QUEUE_DEPTH <= 3);
    configASSERT(SEND_WAIT_TICKS >= 0 && SEND_WAIT_TICKS <= 4);
    configASSERT(PRODUCER_GAP >= 1 && PRODUCER_GAP <= 2);
    configASSERT(CONSUMER_GAP >= 2 && CONSUMER_GAP <= 3);
    queue = xQueueCreate(QUEUE_DEPTH, sizeof(unsigned));
    configASSERT(queue != NULL);
    configASSERT(xTaskCreate(producer, "Producer", 256, NULL, 3, &producer_handle) == pdPASS);
    configASSERT(xTaskCreate(consumer, "Consumer", 256, NULL, 2, &consumer_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)producer_handle, 1, 0);
    lab_event(40, (unsigned)consumer_handle, 2, 0);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
