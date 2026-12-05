#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

#define POOL_SIZE 2
#define SERVICE_TICKS 3
#define WAIT_TICKS 8
#define PACKETS 4
#define CAPTURE_TICKS 20

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned sequence, value;
} Packet;

typedef struct {
    unsigned call, returned, result, slot, sequence, value, count, sampled;
} Observation;

enum { FREE_QUEUE = 1, READY_QUEUE = 2 };
static Packet pool[POOL_SIZE]; /* Storage lives for the entire program. */
static QueueHandle_t free_queue, ready_queue;
static Observation acquired[PACKETS], published[PACKETS];
static Observation received[PACKETS], released[PACKETS];
static unsigned retained_sequence[PACKETS], retained_value[PACKETS];
static volatile unsigned producer_done, consumer_done;

/* Use the identity of a real pool member, not a raw address or subtraction. */
static unsigned slot_of(const Packet *p)
{
    for (unsigned i = 0; i < POOL_SIZE; ++i)
        if (p == &pool[i]) return i;
    configASSERT(0);
    return 0;
}

/*
 * Record an owned token's fields before a send, or after a successful receive.
 * A successful send transfers ownership. Nothing below dereferences the
 * packet after a send, even if the receiver ran before this call returned.
 */
static BaseType_t token_call(Observation *r, unsigned id, unsigned which,
                             unsigned send, Packet **token, TickType_t wait)
{
    QueueHandle_t q = which == FREE_QUEUE ? free_queue : ready_queue;
    r->call = xTaskGetTickCount();
    lab_event(82, id, r->call, which * 1000 + (send ? 100 : 200) + wait);
    if (send) {
        r->slot = slot_of(*token);
        lab_event(86, id, 0, r->slot);
        if (which == READY_QUEUE) {
            r->sequence = (*token)->sequence;
            r->value = (*token)->value;
            lab_event(84, id, r->sequence, r->value);
        }
    }

    /* Queue items have size sizeof(Packet *), not sizeof(Packet). */
    BaseType_t result = send ? xQueueSend(q, token, wait)
                             : xQueueReceive(q, token, wait);
    r->returned = xTaskGetTickCount();
    r->result = result == pdPASS;
    lab_event(83, id, r->returned, r->result);
    if (!send && result == pdPASS) {
        r->slot = slot_of(*token);
        lab_event(86, id, 0, r->slot);
        if (which == READY_QUEUE) {
            r->sequence = (*token)->sequence;
            r->value = (*token)->value;
            lab_event(84, id, r->sequence, r->value);
        }
    }
    r->count = uxQueueMessagesWaiting(q);
    r->sampled = xTaskGetTickCount();
    lab_event(85, id, r->sampled, r->count);
    return result;
}

static void producer(void *parameter)
{
    (void)parameter;
    for (unsigned i = 0; i < PACKETS; ++i) {
        Packet *p; /* Local pointer variable; it points into static pool. */
        configASSERT(token_call(&acquired[i], 101 + 2*i, FREE_QUEUE,
                                0, &p, WAIT_TICKS) == pdPASS);
        p->sequence = i + 1;
        p->value = (i + 1) * 10 + 7;
        configASSERT(token_call(&published[i], 102 + 2*i, READY_QUEUE,
                                1, &p, 0) == pdPASS);
        /* Ownership has passed to the ready queue/consumer. Do not touch *p. */
        if (i + 1 < PACKETS) vTaskDelay(1);
    }
    producer_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void consumer(void *parameter)
{
    (void)parameter;
    for (unsigned i = 0; i < PACKETS; ++i) {
        Packet *p;
        configASSERT(token_call(&received[i], 201 + 2*i, READY_QUEUE,
                                0, &p, WAIT_TICKS) == pdPASS);
        /* The consumer owns this packet until it returns the token. */
        configASSERT(p->sequence == i + 1);
        configASSERT(p->value == (i + 1) * 10 + 7);
        vTaskDelay(SERVICE_TICKS);
        retained_sequence[i] = p->sequence;
        retained_value[i] = p->value;
        lab_event(89, 201 + 2*i, retained_sequence[i], retained_value[i]);
        configASSERT(retained_sequence[i] == received[i].sequence);
        configASSERT(retained_value[i] == received[i].value);
        configASSERT(token_call(&released[i], 202 + 2*i, FREE_QUEUE,
                                1, &p, 0) == pdPASS);
        /* The producer may now own/reuse that packet. Do not touch *p. */
    }
    consumer_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

/*
 * After both workers have parked, the reporter temporarily owns the free
 * tokens. Check the actual identities without reading any packet payload,
 * then restore the queue. This untimed check is outside the sealed trace.
 */
static unsigned verify_free_slots(void)
{
    Packet *tokens[POOL_SIZE];
    unsigned seen = 0, distinct = 0;
    for (unsigned i = 0; i < POOL_SIZE; ++i) {
        configASSERT(xQueueReceive(free_queue, &tokens[i], 0) == pdPASS);
        unsigned bit = 1u << slot_of(tokens[i]);
        configASSERT((seen & bit) == 0); /* No duplicate slot token. */
        seen |= bit;
        ++distinct;
    }
    configASSERT(seen == (1u << POOL_SIZE) - 1u);
    configASSERT(uxQueueMessagesWaiting(free_queue) == 0);
    for (unsigned i = 0; i < POOL_SIZE; ++i)
        configASSERT(xQueueSend(free_queue, &tokens[i], 0) == pdPASS);
    configASSERT(uxQueueMessagesWaiting(free_queue) == POOL_SIZE);
    configASSERT(uxQueueMessagesWaiting(ready_queue) == 0);
    return distinct;
}

static void observer(void *parameter)
{
    (void)parameter;
    TickType_t start = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    lab_event(87, FREE_QUEUE, start, POOL_SIZE);
    lab_event(87, READY_QUEUE, start, POOL_SIZE);
    lab_event(88, FREE_QUEUE, start, uxQueueMessagesWaiting(free_queue));
    lab_event(88, READY_QUEUE, start, uxQueueMessagesWaiting(ready_queue));
    vTaskDelay(CAPTURE_TICKS);
    configASSERT(producer_done && consumer_done);
    unsigned free_count = uxQueueMessagesWaiting(free_queue);
    unsigned ready_count = uxQueueMessagesWaiting(ready_queue);
    configASSERT(free_count == POOL_SIZE && ready_count == 0);
    unsigned horizon = xTaskGetTickCount();
    lab_event(88, FREE_QUEUE, horizon, free_count);
    lab_event(88, READY_QUEUE, horizon, ready_count);
    lab_trace_seal(horizon);
    unsigned distinct = verify_free_slots();

    printf("Pool size: %u; service: %u ticks\n",
           (unsigned)POOL_SIZE, (unsigned)SERVICE_TICKS);
    for (unsigned i = 0; i < PACKETS; ++i) {
        printf("Producer packet %u: slot %u, acquired tick %u, published return %u\n",
               published[i].sequence, acquired[i].slot, acquired[i].returned,
               published[i].returned);
        printf("Consumer packet %u: slot %u, acquired tick %u, value %u\n",
               received[i].sequence, received[i].slot, received[i].returned,
               received[i].value);
        printf("Retained item %u / value %u; free return tick %u\n",
               retained_sequence[i], retained_value[i], released[i].returned);
    }
    printf("Final samples: free %u, ready %u\n", free_count, ready_count);
    printf("Verified distinct free slots: %u (all restored)\n", distinct);
    printf("Delivered %u packets\n", (unsigned)PACKETS);
    lab_event(100, PACKETS * 4, PACKETS * 4, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t producer_handle, consumer_handle, observer_handle;
    configASSERT(POOL_SIZE >= 1 && POOL_SIZE <= 3);
    configASSERT(SERVICE_TICKS >= 2 && SERVICE_TICKS <= 4);
    configASSERT(PACKETS == 4 && WAIT_TICKS == 8 && CAPTURE_TICKS == 20);
    free_queue = xQueueCreate(POOL_SIZE, sizeof(Packet *));
    ready_queue = xQueueCreate(POOL_SIZE, sizeof(Packet *));
    configASSERT(free_queue != NULL && ready_queue != NULL);
    /* Before starting the scheduler all pool tokens belong to the free queue. */
    for (unsigned i = 0; i < POOL_SIZE; ++i) {
        Packet *p = &pool[i];
        configASSERT(xQueueSend(free_queue, &p, 0) == pdPASS);
    }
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
