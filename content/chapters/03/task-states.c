#include "FreeRTOS.h"
#include "task.h"

#define WORKER_DELAY_TICKS 4
#define CAPTURE_TICKS 8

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

/* Ask the actual kernel about a task at this point in time. */
static void sample_state(TaskHandle_t task)
{
    eTaskState state = eTaskGetState(task);
    lab_event(61, (unsigned)task, xTaskGetTickCount(), (unsigned)state);
}

static void worker(void *parameter)
{
    (void)parameter;
    /* Phase 1 means the worker reached its delay. */
    lab_event(63, 4, xTaskGetTickCount(), 1);
    vTaskDelay(WORKER_DELAY_TICKS);
    /* Phase 2 means it is executing again after the delay. */
    lab_event(63, 4, xTaskGetTickCount(), 2);
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void observer(void *parameter)
{
    (void)parameter;
    /* The kernel creates the Idle task during scheduler startup. */
    TaskHandle_t idle = xTaskGetIdleTaskHandle();
    lab_event(40, (unsigned)idle, 0, 0);

    sample_state(observer_handle);
    sample_state(worker_handle);

    delay_until(1);
    sample_state(worker_handle);

    delay_until(4);
    sample_state(worker_handle);

    delay_until(6);
    sample_state(worker_handle);

    delay_until(CAPTURE_TICKS);
    lab_event(100, 5, 0, xTaskGetTickCount());
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(WORKER_DELAY_TICKS >= 2 && WORKER_DELAY_TICKS <= 6);
    configASSERT(xTaskCreate(worker, "Worker", 256, NULL, 2, &worker_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 3, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    lab_event(40, (unsigned)worker_handle, 4, 0);
    vTaskStartScheduler();
    configASSERT(0); /* Unexpected scheduler return. */
    return 0;
}

void vApplicationTickHook(void) {}
