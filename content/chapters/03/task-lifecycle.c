#include "FreeRTOS.h"
#include "task.h"

#define INTENDED_WAKE_TICK 3
#define RESUME_TICK 5
#define CAPTURE_TICKS 9

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);

static TaskHandle_t observer_handle, worker_handle;

static void delay_until(TickType_t target)
{
    TickType_t now = xTaskGetTickCount();
    configASSERT(now <= target);
    if (now < target)
        vTaskDelay(target - now);
    configASSERT(xTaskGetTickCount() == target);
}

static void sample_worker(void)
{
    /* Only call before the worker can delete itself. */
    eTaskState state = eTaskGetState(worker_handle);
    lab_event(61, (unsigned)worker_handle, xTaskGetTickCount(), (unsigned)state);
}

static void worker(void *parameter)
{
    (void)parameter;
    lab_event(63, 4, xTaskGetTickCount(), 1);
    vTaskDelay(INTENDED_WAKE_TICK);
    lab_event(63, 4, xTaskGetTickCount(), 2);

    /* This is an application request marker, not the kernel deletion hook. */
    lab_event(62, (unsigned)worker_handle, xTaskGetTickCount(), 3);
    worker_handle = NULL;
    vTaskDelete(NULL); /* Delete the calling task; it must not return. */
    configASSERT(0);
    for (;;) {}
}

static void observer(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);

    delay_until(1);
    sample_worker(); /* Blocked in the original delay. */
    lab_event(62, (unsigned)worker_handle, xTaskGetTickCount(), 1);
    vTaskSuspend(worker_handle);
    sample_worker();

    delay_until(INTENDED_WAKE_TICK);
    sample_worker(); /* Still suspended, despite the old wake tick. */

    delay_until(RESUME_TICK);
    sample_worker();
    lab_event(62, (unsigned)worker_handle, xTaskGetTickCount(), 2);
    vTaskResume(worker_handle);
    sample_worker(); /* Ready, while the higher-priority observer runs. */

    /* From here on, the worker may self-delete. Never query its handle. */
    delay_until(CAPTURE_TICKS);
    lab_event(100, 5, 0, xTaskGetTickCount());
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(RESUME_TICK > INTENDED_WAKE_TICK && RESUME_TICK <= 7);
    configASSERT(xTaskCreate(worker, "Worker", 256, NULL, 2, &worker_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 3, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    lab_event(40, (unsigned)worker_handle, 4, 0);
    vTaskStartScheduler();
    configASSERT(0); /* Unexpected scheduler return. */
    return 0;
}

void vApplicationTickHook(void) {}
