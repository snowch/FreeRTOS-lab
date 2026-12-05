#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

#define A_COUNT 3
#define B_COUNT 3
#define A_INCREMENT 2
#define B_INCREMENT 3
#define QUEUE_DEPTH 2
#define SEND_WAIT_TICKS 4
#define RECEIVE_WAIT_TICKS 6
#define CAPTURE_TICKS 20

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned source, ordinal, amount;
} Contribution;
typedef struct {
    unsigned tag, count, increment, gap;
} Settings;
typedef struct {
    unsigned call, returned, amount;
} Sent;
typedef struct {
    Sent sent[3];
    unsigned subtotal;
} ProducerReport;
typedef struct {
    unsigned source, ordinal, amount, tick, total;
} Receipt;

static const Settings settings[2] = {
    {1, A_COUNT, A_INCREMENT, 1},
    {2, B_COUNT, B_INCREMENT, 2}
};

static QueueHandle_t contributions;
static ProducerReport producer_reports[2];
static Receipt receipts[6];
static volatile unsigned producer_done[2], owner_done;
static unsigned received_count, owner_total;

static void producer(void *parameter)
{
    const Settings *s = parameter;
    ProducerReport *r = &producer_reports[s->tag - 1];
    unsigned subtotal = 0; /* Private to this producer. */
    for (unsigned i = 0; i < s->count; ++i) {
        Contribution item;
        item.source = s->tag;
        item.ordinal = i + 1;
        item.amount = s->increment;
        unsigned id = item.source * 10 + item.ordinal;
        Sent *sent = &r->sent[i];
        sent->amount = item.amount;
        sent->call = xTaskGetTickCount();
        lab_event(91, id, sent->call, item.amount);
        BaseType_t result = xQueueSend(contributions, &item, SEND_WAIT_TICKS);
        sent->returned = xTaskGetTickCount();
        lab_event(92, id, sent->returned, result == pdPASS);
        /* This protocol requires delivery. Do not count a failed send. */
        configASSERT(result == pdPASS);
        subtotal += item.amount;
        if (i + 1 < s->count) vTaskDelay(s->gap);
    }
    r->subtotal = subtotal;
    lab_event(96, s->tag, s->count, subtotal);
    producer_done[s->tag - 1] = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void owner(void *parameter)
{
    (void)parameter;
    unsigned total = 0; /* Only this task modifies its running total. */
    unsigned seen[2] = {0, 0};
    for (unsigned i = 0; i < A_COUNT + B_COUNT; ++i) {
        Contribution item;
        BaseType_t result = xQueueReceive(contributions, &item, RECEIVE_WAIT_TICKS);
        configASSERT(result == pdPASS); /* Do not read an item after failure. */
        unsigned tick = xTaskGetTickCount();
        configASSERT(item.source == 1 || item.source == 2);
        unsigned index = item.source - 1;
        configASSERT(item.ordinal >= 1 && item.ordinal <= settings[index].count);
        configASSERT(item.amount == settings[index].increment);
        unsigned bit = 1u << (item.ordinal - 1);
        configASSERT((seen[index] & bit) == 0);
        seen[index] |= bit;
        unsigned id = item.source * 10 + item.ordinal;
        lab_event(93, id, tick, item.amount);
        total += item.amount;
        lab_event(94, id, tick, total);

        Receipt *r = &receipts[i];
        r->source = item.source;
        r->ordinal = item.ordinal;
        r->amount = item.amount;
        r->tick = tick;
        r->total = total;
        ++received_count;
    }
    configASSERT(seen[0] == (1u << A_COUNT) - 1 && seen[1] == (1u << B_COUNT) - 1);
    owner_total = total;
    owner_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void reporter(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    unsigned initial = uxQueueMessagesWaiting(contributions);
    lab_event(97, 0, xTaskGetTickCount(), initial);
    vTaskDelay(CAPTURE_TICKS);
    configASSERT(producer_done[0] && producer_done[1] && owner_done);
    unsigned remaining = uxQueueMessagesWaiting(contributions);
    configASSERT(initial == 0 && remaining == 0);
    configASSERT(received_count == A_COUNT + B_COUNT);
    configASSERT(owner_total == producer_reports[0].subtotal + producer_reports[1].subtotal);
    unsigned horizon = xTaskGetTickCount();
    lab_event(97, 0, horizon, remaining);
    lab_trace_seal(horizon);

    printf("Queue depth: %u; send wait: %u ticks; receive wait: %u ticks\n",
           (unsigned)QUEUE_DEPTH, (unsigned)SEND_WAIT_TICKS, (unsigned)RECEIVE_WAIT_TICKS);
    for (unsigned index = 0; index < 2; ++index) {
        const Settings *s = &settings[index];
        ProducerReport *r = &producer_reports[index];
        const char *name = index == 0 ? "A" : "B";
        for (unsigned i = 0; i < s->count; ++i) {
            Sent *sent = &r->sent[i];
            printf("%s sent %u: amount %u; ", name, i + 1, sent->amount);
            printf("call %u, return %u\n", sent->call, sent->returned);
        }
        printf("%s private subtotal: %u\n", name, r->subtotal);
    }
    for (unsigned i = 0; i < received_count; ++i) {
        Receipt *r = &receipts[i];
        printf("Owner receipt %u: %s%u, amount %u; ",
               i + 1, r->source == 1 ? "A" : "B", r->ordinal, r->amount);
        printf("tick %u, running total %u\n", r->tick, r->total);
    }
    printf("Received: %u; final queue count: %u\n", received_count, remaining);
    printf("Owner total: %u\n", owner_total);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, received_count, owner_total, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(A_COUNT >= 1 && A_COUNT <= 3 && B_COUNT >= 1 && B_COUNT <= 3);
    configASSERT(A_INCREMENT >= 1 && A_INCREMENT <= 100 && B_INCREMENT >= 1 && B_INCREMENT <= 100);
    configASSERT(QUEUE_DEPTH == 2 && SEND_WAIT_TICKS == 4 && RECEIVE_WAIT_TICKS == 6 && CAPTURE_TICKS == 20);
    contributions = xQueueCreate(QUEUE_DEPTH, sizeof(Contribution));
    configASSERT(contributions != NULL);
    TaskHandle_t a_handle, b_handle, owner_handle, reporter_handle;
    configASSERT(xTaskCreate(producer, "Producer A", 256, (void *)&settings[0], 2, &a_handle) == pdPASS);
    configASSERT(xTaskCreate(producer, "Producer B", 256, (void *)&settings[1], 1, &b_handle) == pdPASS);
    configASSERT(xTaskCreate(owner, "Owner", 256, NULL, 3, &owner_handle) == pdPASS);
    configASSERT(xTaskCreate(reporter, "Reporter", 256, NULL, 4, &reporter_handle) == pdPASS);
    lab_event(40, (unsigned)a_handle, 1, 0);
    lab_event(40, (unsigned)b_handle, 2, 0);
    lab_event(40, (unsigned)owner_handle, 3, 0);
    lab_event(40, (unsigned)reporter_handle, 4, 0);
    lab_event(110, 1, A_COUNT, A_INCREMENT);
    lab_event(110, 2, B_COUNT, B_INCREMENT);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
