#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

/* 0: drop newest; 1: overwrite latest snapshot */
#define OVERLOAD_POLICY 0
#define PRODUCER_GAP 1
#define READING_BASE 100
#define OFFER_COUNT 5
#define ATTEMPT_COUNT 6
#define CAPTURE_TICKS 17

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct { unsigned sequence, value; } Snapshot;
typedef struct { unsigned call, returned, success, value; } Offer;
typedef struct { unsigned call, returned, success, processed, gap; Snapshot item; } Receive;
static QueueHandle_t snapshots;
static TickType_t origin;
static Offer offers[OFFER_COUNT];
static Receive receives[ATTEMPT_COUNT];
static unsigned displayed_sequence, displayed_value, observed_gaps;
static volatile unsigned producer_done, consumer_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void producer(void *parameter)
{
    (void)parameter;
    for (unsigned i = 0; i < OFFER_COUNT; ++i) {
        wait_until(i * PRODUCER_GAP);
        unsigned id = i + 1;
        Snapshot item = {id, READING_BASE + id};
        Offer *r = &offers[i];
        r->value = item.value;
        r->call = xTaskGetTickCount();
        lab_event(181, id, r->call, item.value);
        /* Both operations copy the complete Snapshot. Overwrite is for this
           length-one queue only, not a general replacement for FIFO sends. */
        BaseType_t status;
        if (OVERLOAD_POLICY == 1) status = xQueueOverwrite(snapshots, &item);
        else status = xQueueSend(snapshots, &item, 0);
        r->returned = xTaskGetTickCount();
        r->success = status == pdPASS;
        lab_event(182, id, r->returned, r->success);
    }
    producer_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void consumer(void *parameter)
{
    (void)parameter;
    for (unsigned i = 0; i < ATTEMPT_COUNT; ++i) {
        wait_until(3 * i);
        unsigned id = i + 1;
        Receive *r = &receives[i];
        r->call = xTaskGetTickCount();
        lab_event(183, id, r->call, 0);
        BaseType_t status = xQueueReceive(snapshots, &r->item, 0);
        r->returned = xTaskGetTickCount();
        r->success = status == pdPASS;
        lab_event(184, id, r->returned, r->success);
        if (r->success) {
            lab_event(185, id, r->item.sequence, r->item.value);
            configASSERT(r->item.sequence > displayed_sequence && r->item.sequence <= OFFER_COUNT);
            r->gap = r->item.sequence - displayed_sequence - 1;
            observed_gaps += r->gap;
            /* Resynchronize using the complete absolute value, not deltas. */
            displayed_sequence = r->item.sequence;
            displayed_value = r->item.value;
            r->processed = xTaskGetTickCount();
            lab_event(186, id, r->processed, r->gap);
        }
        /* Failed receive: do not read the buffer or change display state. */
    }
    consumer_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    unsigned initial = uxQueueMessagesWaiting(snapshots);
    lab_event(187, 0, xTaskGetTickCount(), initial);
    configASSERT(initial == 0);
    wait_until(CAPTURE_TICKS);
    configASSERT(producer_done && consumer_done);
    unsigned accepted = 0, received = 0;
    for (unsigned i = 0; i < OFFER_COUNT; ++i) accepted += offers[i].success;
    for (unsigned i = 0; i < ATTEMPT_COUNT; ++i) received += receives[i].success;
    unsigned final = uxQueueMessagesWaiting(snapshots);
    unsigned missing = observed_gaps + OFFER_COUNT - displayed_sequence;
    unsigned horizon = xTaskGetTickCount();
    lab_event(187, 0, horizon, final);
    lab_event(188, 0, OFFER_COUNT, missing);
    lab_event(189, 0, displayed_sequence, displayed_value);
    configASSERT(final == 0 && received <= accepted && missing + received == OFFER_COUNT);
    lab_trace_seal(horizon);

    printf("Policy: %s; producer gap %u ticks; queue capacity 1\n", OVERLOAD_POLICY ? "overwrite latest" : "drop newest", PRODUCER_GAP);
    printf("Initial queue count: %u\n", initial);
    for (unsigned i = 0; i < OFFER_COUNT; ++i) {
        Offer *r = &offers[i];
        printf("Offer %u: value %u; call %u, return %u; %s\n", i + 1, r->value, r->call, r->returned, r->success ? "accepted" : "rejected");
    }
    for (unsigned i = 0; i < ATTEMPT_COUNT; ++i) {
        Receive *r = &receives[i];
        printf("Receive %u: call %u, return %u; ", i + 1, r->call, r->returned);
        if (r->success) printf("sequence %u; value %u; missing before %u; display updated at %u\n", r->item.sequence, r->item.value, r->gap, r->processed);
        else puts("failure; no item processed");
    }
    printf("Offered: %u; accepted: %u; rejected: %u; received: %u\n", OFFER_COUNT, accepted, OFFER_COUNT - accepted, received);
    printf("Known fixture sequences missing: %u; final displayed sequence %u, value %u\n", missing, displayed_sequence, displayed_value);
    printf("Final queue count: %u\n", final);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, accepted, received, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t producer_handle, consumer_handle, reporter;
    configASSERT(OVERLOAD_POLICY >= 0 && OVERLOAD_POLICY <= 1);
    configASSERT(PRODUCER_GAP >= 1 && PRODUCER_GAP <= 3);
    configASSERT(READING_BASE >= 0 && READING_BASE <= 1000);
    configASSERT(OFFER_COUNT == 5 && ATTEMPT_COUNT == 6 && CAPTURE_TICKS == 17);
    snapshots = xQueueCreate(1, sizeof(Snapshot));
    configASSERT(snapshots != NULL);
    configASSERT(xTaskCreate(producer, "Producer", 256, NULL, 3, &producer_handle) == pdPASS);
    configASSERT(xTaskCreate(consumer, "Consumer", 256, NULL, 2, &consumer_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 320, NULL, 4, &reporter) == pdPASS);
    lab_event(40, (unsigned)producer_handle, 1, 0);
    lab_event(40, (unsigned)consumer_handle, 2, 0);
    lab_event(40, (unsigned)reporter, 3, 0);
    lab_event(180, OVERLOAD_POLICY, PRODUCER_GAP, READING_BASE);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
