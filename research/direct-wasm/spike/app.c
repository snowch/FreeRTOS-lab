#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

void lab_value(uint32_t type, uint32_t value);
void lab_tick(void);
static QueueHandle_t queue;
static void reader(void *arg) {
    volatile uint32_t running = 100;
    for (;;) {
        uint32_t value = 0;
        xQueueReceive(queue, &value, portMAX_DELAY);
        running += value;
        lab_value(101, running);
    }
}
static void sensor(void *arg) {
    uint32_t value = 7;
    for (;;) {
        lab_value(102, value);
        xQueueSend(queue, &value, 0);
        value += 3;
        vTaskDelay(4);
    }
}
int main(void) {
    queue = xQueueCreate(2, sizeof(uint32_t));
    configASSERT(queue);
    configASSERT(xTaskCreate(reader, "reader", 8192, 0, 3, 0)==pdPASS);
    configASSERT(xTaskCreate(sensor, "sensor", 8192, 0, 2, 0)==pdPASS);
    vTaskStartScheduler();
    return 0;
}
