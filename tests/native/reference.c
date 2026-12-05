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
static TaskHandle_t middle_handle, high_handle;
static const int high_canary = 42;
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

static void high(void *parameter)
{
    int received = -1;
    volatile int persistent = *(const int *)parameter;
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
    /* Order does not assume low/middle finish within three host ticks. */
    configASSERT(ulTaskNotifyTake(pdTRUE, portMAX_DELAY) == 1);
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

static void low(void *parameter)
{
    int reading = *(const int *)parameter;
    volatile int persistent = reading ^ 0x5a5a;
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
    configASSERT(reading == SENSOR_VALUE && persistent == (SENSOR_VALUE ^ 0x5a5a));
    record(7);
    xTaskNotifyGive(high_handle);
    park();
}

int main(void)
{
    static int sensor_value = SENSOR_VALUE;
    mailbox = xQueueCreate(1, sizeof(int));
    mutex = xSemaphoreCreateMutex();
    SemaphoreHandle_t slots = xSemaphoreCreateCounting(2, 0);
    configASSERT(mailbox && mutex && slots);
    configASSERT(xSemaphoreTake(slots, 0) == pdFAIL);
    configASSERT(xSemaphoreGive(slots) == pdPASS);
    configASSERT(xSemaphoreTake(slots, 0) == pdPASS);
    configASSERT(xTaskCreate(low, "low", 4096, &sensor_value, 1, NULL) == pdPASS);
    configASSERT(xTaskCreate(middle, "middle", 4096, NULL, 2, &middle_handle) == pdPASS);
    configASSERT(xTaskCreate(high, "high", 4096, (void *)&high_canary, 3, &high_handle) == pdPASS);
    vTaskStartScheduler();
    return EXIT_FAILURE;
}
