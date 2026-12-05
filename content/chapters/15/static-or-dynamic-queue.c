#include <stdio.h>
#include <stdint.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

#define USE_STATIC 0
#define DEPTH 4
#define READING_COUNT 3

typedef struct {
    unsigned sequence, value;
} Reading;

#if USE_STATIC
/* Caller-owned objects remain alive for the entire queue lifetime. */
static StaticQueue_t control;
static uint8_t storage[DEPTH * sizeof(Reading)];
#endif

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);
static volatile unsigned malloc_failures;

/* The fixed memory profile requires this returning callback. */
void vApplicationMallocFailedHook(void)
{
    if (malloc_failures < 1000) ++malloc_failures;
}

typedef struct {
    unsigned free_bytes, minimum_bytes;
} HeapSample;

static void sample_heap(unsigned stage, HeapSample *sample)
{
    sample->free_bytes = (unsigned)xPortGetFreeHeapSize();
    sample->minimum_bytes = (unsigned)xPortGetMinimumEverFreeHeapSize();
    lab_event(232, stage, sample->free_bytes, sample->minimum_bytes);
}

static void owner(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    /* Sample after scheduler initialization, not before task creation. */
    HeapSample before;
    sample_heap(0, &before);
    QueueHandle_t queue;
#if USE_STATIC
    queue = xQueueCreateStatic(DEPTH, sizeof(Reading), storage, &control);
#else
    queue = xQueueCreate(DEPTH, sizeof(Reading));
#endif
    configASSERT(queue != NULL);
    HeapSample created;
    sample_heap(1, &created);

    unsigned sent = 0, received = 0, sum = 0;
    Reading copies[READING_COUNT];
    for (unsigned i = 1; i <= READING_COUNT; ++i) {
        Reading reading = {i, 100 + i};
        BaseType_t result = xQueueSend(queue, &reading, 0);
        lab_event(233, i, reading.value, result == pdPASS);
        configASSERT(result == pdPASS);
        ++sent;
    }
    for (unsigned i = 1; i <= READING_COUNT; ++i) {
        Reading reading;
        BaseType_t result = xQueueReceive(queue, &reading, 0);
        lab_event(235, i, result == pdPASS, 0);
        configASSERT(result == pdPASS);
        configASSERT(reading.sequence == i && reading.value == 100 + i);
        lab_event(234, i, reading.sequence, reading.value);
        copies[i - 1].sequence = reading.sequence;
        copies[i - 1].value = reading.value;
        ++received;
        sum += reading.value;
    }
    unsigned empty = (unsigned)uxQueueMessagesWaiting(queue);
    configASSERT(empty == 0);
    /* Only this task has the handle; nobody is waiting or using the queue. */
    vQueueDelete(queue);
    queue = NULL;
    HeapSample deleted;
    sample_heap(2, &deleted);
    lab_event(236, 0, empty, malloc_failures);
    configASSERT(malloc_failures == 0);
    configASSERT(deleted.free_bytes == before.free_bytes);
    configASSERT(created.minimum_bytes <= before.minimum_bytes &&
                 deleted.minimum_bytes <= created.minimum_bytes);
#if USE_STATIC
    configASSERT(created.free_bytes == before.free_bytes);
#else
    configASSERT(created.free_bytes < before.free_bytes);
#endif
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Queue allocation: %s; depth %u\n", USE_STATIC ? "static" : "dynamic", (unsigned)DEPTH);
    printf("Item size: %u bytes; requested payload storage: %u bytes\n",
        (unsigned)sizeof(Reading), (unsigned)(DEPTH * sizeof(Reading)));
    printf("StaticQueue_t type size: %u bytes; caller supplies storage: %s\n",
        (unsigned)sizeof(StaticQueue_t), USE_STATIC ? "yes" : "no");
    printf("Heap before create: free %u; minimum ever %u bytes\n", before.free_bytes, before.minimum_bytes);
    printf("Heap after create: free %u; minimum ever %u bytes\n", created.free_bytes, created.minimum_bytes);
    printf("Free heap decrease at create: %u bytes\n", before.free_bytes - created.free_bytes);
    for (unsigned i = 0; i < received; ++i)
        printf("Received %u: sequence %u; value %u\n", i + 1, copies[i].sequence, copies[i].value);
    printf("Sent: %u; received: %u; value sum %u; queue count before delete %u\n",
        sent, received, sum, empty);
    printf("Heap after delete: free %u; minimum ever %u bytes\n",
        deleted.free_bytes, deleted.minimum_bytes);
    printf("Malloc-failed hook calls: %u\n", malloc_failures);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, sent, received, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t task;
    configASSERT(USE_STATIC == 0 || USE_STATIC == 1);
    configASSERT(DEPTH >= 4 && DEPTH <= 6 && READING_COUNT == 3);
    lab_event(230, USE_STATIC, DEPTH, sizeof(Reading));
    lab_event(231, USE_STATIC, DEPTH * sizeof(Reading), sizeof(StaticQueue_t));
    configASSERT(xTaskCreate(owner, "Owner", 512, NULL, 3, &task) == pdPASS);
    lab_event(40, (unsigned)task, 1, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
