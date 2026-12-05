#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

#define QUEUE_DEPTH 2
#define THIRD_VALUE 30

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned sequence, value;
} Reading;

enum { SEND = 1, RECEIVE = 2, PEEK = 3 };
typedef struct {
    unsigned operation, call, returned, result, sequence, value, count, sampled;
} Observation;

static QueueHandle_t queue;
static Observation records[9];
static unsigned used;

/* One task calls operate(). These are observations of public queue APIs. */
static BaseType_t operate(unsigned operation, Reading *item)
{
    configASSERT(used < 9);
    Observation *r = &records[used];
    unsigned id = 101 + used++;
    r->operation = operation;
    r->call = xTaskGetTickCount();
    lab_event(82, id, r->call, operation * 100); /* No wait. */
    if (operation == SEND) {
        r->sequence = item->sequence;
        r->value = item->value;
        lab_event(84, id, r->sequence, r->value);
    }
    BaseType_t result;
    if (operation == SEND)
        result = xQueueSend(queue, item, 0);
    else if (operation == PEEK)
        result = xQueuePeek(queue, item, 0);
    else
        result = xQueueReceive(queue, item, 0);

    r->returned = xTaskGetTickCount();
    r->result = result == pdPASS;
    lab_event(83, id, r->returned, r->result);
    /* A failed receive or peek provides no new item to read. */
    if (operation != SEND && result == pdPASS) {
        r->sequence = item->sequence;
        r->value = item->value;
        lab_event(84, id, r->sequence, r->value);
    }
    r->count = uxQueueMessagesWaiting(queue);
    r->sampled = xTaskGetTickCount();
    lab_event(85, id, r->sampled, r->count);
    return result;
}

static void experiment(void *parameter)
{
    (void)parameter;
    lab_event(87, 0, xTaskGetTickCount(), QUEUE_DEPTH);
    lab_event(88, 0, xTaskGetTickCount(), uxQueueMessagesWaiting(queue));
    Reading scratch, output;

    scratch.sequence = 1;
    scratch.value = 10;
    configASSERT(operate(SEND, &scratch) == pdPASS);

    /* Reuse the original storage: the queue already copied its bytes. */
    scratch.value = 999;
    configASSERT(operate(PEEK, &output) == pdPASS);

    scratch.sequence = 2;
    scratch.value = 20;
    operate(SEND, &scratch);
    scratch.sequence = 3;
    scratch.value = THIRD_VALUE;
    operate(SEND, &scratch);

    /* Only attempt a bounded number of successful removals. */
    for (unsigned i = 0; i < 3 && uxQueueMessagesWaiting(queue) != 0; ++i)
        configASSERT(operate(RECEIVE, &output) == pdPASS);
    configASSERT(operate(RECEIVE, &output) != pdPASS);
    configASSERT(operate(PEEK, &output) != pdPASS);

    unsigned remaining = uxQueueMessagesWaiting(queue);
    lab_event(88, 0, xTaskGetTickCount(), remaining);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Queue depth: %u\n", (unsigned)QUEUE_DEPTH);
    unsigned successes = 0;
    for (unsigned i = 0; i < used; ++i) {
        const Observation *r = &records[i];
        const char *name = r->operation == SEND ? "Send" :
                           r->operation == PEEK ? "Peek" : "Receive";
        printf("%s %u: ", name, i + 1);
        if (r->operation == SEND || r->result)
            printf("item %u / value %u; ", r->sequence, r->value);
        printf("%s; sampled count %u\n",
               r->result ? "success" : "failure", r->count);
        successes += r->result;
    }
    printf("Queue empty final sample: %u\n", remaining);
    printf("Completed API calls: %u; successful calls: %u\n", used, successes);
    lab_event(100, used, successes, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t task;
    configASSERT(QUEUE_DEPTH >= 1 && QUEUE_DEPTH <= 3);
    queue = xQueueCreate(QUEUE_DEPTH, sizeof(Reading));
    configASSERT(queue != NULL);
    configASSERT(xTaskCreate(experiment, "Copy", 256, NULL, 3, &task) == pdPASS);
    lab_event(40, (unsigned)task, 1, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
