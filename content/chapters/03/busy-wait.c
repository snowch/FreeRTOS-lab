#include "FreeRTOS.h"
#include "task.h"

#define WAIT_TICKS 3
#define USE_BUSY_WAIT 0
#define CAPTURE_TICKS 10

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);

static void sensor(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    TickType_t start = xTaskGetTickCount();
    lab_event(50, 1, start, WAIT_TICKS);

    /* Model a conversion that needs a selected interval to finish. */
    if (USE_BUSY_WAIT) {
        volatile unsigned spins = 0;
        while (xTaskGetTickCount() - start < WAIT_TICKS)
            ++spins;
    } else {
        vTaskDelay(WAIT_TICKS);
    }
    lab_event(51, 1, xTaskGetTickCount(), 0);

    TickType_t target = start + CAPTURE_TICKS;
    TickType_t now = xTaskGetTickCount();
    configASSERT(now < target);
    vTaskDelay(target - now);
    configASSERT(xTaskGetTickCount() == target);
    lab_event(100, 1, 0, xTaskGetTickCount());
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void status(void *parameter)
{
    (void)parameter;
    for (unsigned n = 1;; ++n) {
        lab_event(21, n, xTaskGetTickCount(), n % 2);
        vTaskDelay(1);
    }
}

int main(void)
{
    TaskHandle_t sensor_handle, status_handle;
    configASSERT(WAIT_TICKS >= 1 && WAIT_TICKS <= 7);
    configASSERT(USE_BUSY_WAIT == 0 || USE_BUSY_WAIT == 1);
    configASSERT(xTaskCreate(sensor, "Sensor", 256, NULL, 3, &sensor_handle) == pdPASS);
    configASSERT(xTaskCreate(status, "Status", 256, NULL, 2, &status_handle) == pdPASS);
    lab_event(40, (unsigned)sensor_handle, 1, 0);
    lab_event(40, (unsigned)status_handle, 2, 0);
    vTaskStartScheduler();
    configASSERT(0); /* Unexpected scheduler return. */
    return 0;
}

void vApplicationTickHook(void) {}
