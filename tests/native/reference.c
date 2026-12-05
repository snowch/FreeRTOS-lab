/* Independent native reference: assertions on the actual kernel APIs.
 * Intentionally no stdout calls from scheduled tasks. The controller
 * writes the results only after every other application task has blocked.
 */
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include "semphr.h"
#include <stdio.h>
#include <stdlib.h>

#ifndef SENSOR_VALUE
#define SENSOR_VALUE 731
#endif

static QueueHandle_t mailbox;
static SemaphoreHandle_t mutex;
static TaskHandle_t middle_handle;
static unsigned events[12];
static unsigned count;

static void record(unsigned event)
{
    taskENTER_CRITICAL();
    configASSERT(count < sizeof events / sizeof events[0]);
    events[count++] = event;
    taskEXIT_CRITICAL();
}

static void park(void)
{
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void high(void *unused)
{
    (void) unused;
    int received = -1;
    int persistent = 42;
    record(1);
    configASSERT(xQueueReceive(mailbox, &received, portMAX_DELAY) == pdPASS);
    configASSERT(received == SENSOR_VALUE && persistent == 42);
    record(3);
    configASSERT(xSemaphoreTake(mutex, portMAX_DELAY) == pdPASS);
    record(5);
    configASSERT(xSemaphoreGive(mutex) == pdPASS);
    TickType_t before = xTaskGetTickCount();
    vTaskDelay(3);
    configASSERT(xTaskGetTickCount() - before >= 3);
    configASSERT(received == SENSOR_VALUE && persistent == 42);
    record(8);

    const unsigned expected[] = {1, 2, 3, 4, 5, 6, 7, 8};
    configASSERT(count == sizeof expected / sizeof expected[0]);
    for (unsigned i = 0; i < count; ++i) configASSERT(events[i] == expected[i]);
    printf("PASS: native queue=%d; retained local=%d; order=", received, persistent);
    for (unsigned i = 0; i < count; ++i) printf("%u%s", events[i], i + 1 == count ? "\n" : ",");
    fflush(stdout);
    exit(0);
}

static void middle(void *unused)
{
    (void) unused;
    configASSERT(ulTaskNotifyTake(pdTRUE, portMAX_DELAY) == 1);
    record(6);
    park();
}

static void low(void *unused)
{
    (void) unused;
    int reading = SENSOR_VALUE;
    configASSERT(xSemaphoreTake(mutex, 0) == pdPASS);
    record(2);
    configASSERT(xQueueSend(mailbox, &reading, 0) == pdPASS);
    /* The receiver should preempt, attempt the mutex and block. */
    configASSERT(uxTaskPriorityGet(NULL) == 3);
    xTaskNotifyGive(middle_handle);
    /* Middle is ready, but inherited priority outranks it. */
    record(4);
    configASSERT(xSemaphoreGive(mutex) == pdPASS);
    configASSERT(uxTaskPriorityGet(NULL) == 1);
    record(7);
    park();
}

int main(void)
{
    mailbox = xQueueCreate(1, sizeof(int));
    mutex = xSemaphoreCreateMutex();
    SemaphoreHandle_t slots = xSemaphoreCreateCounting(2, 0);
    configASSERT(mailbox && mutex && slots);
    configASSERT(xSemaphoreTake(slots, 0) == pdFAIL);
    configASSERT(xSemaphoreGive(slots) == pdPASS);
    configASSERT(xSemaphoreTake(slots, 0) == pdPASS);
    configASSERT(xTaskCreate(low, "low", 4096, NULL, 1, NULL) == pdPASS);
    configASSERT(xTaskCreate(middle, "middle", 4096, NULL, 2, &middle_handle) == pdPASS);
    configASSERT(xTaskCreate(high, "high", 4096, NULL, 3, NULL) == pdPASS);
    vTaskStartScheduler();
    return EXIT_FAILURE;
}
