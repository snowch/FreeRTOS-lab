/* Independent browser lifecycle qualification. No stale handles queried. */
#include "FreeRTOS.h"
#include "task.h"

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
static TaskHandle_t worker_handle;
static const unsigned initial = 17;

static void sample(TaskHandle_t handle, eTaskState expected)
{
    eTaskState state = eTaskGetState(handle);
    lab_event(61, (unsigned)handle, xTaskGetTickCount(), (unsigned)state);
    configASSERT(state == expected);
}

static void worker(void *parameter)
{
    volatile unsigned accumulator = *(const unsigned *)parameter;
    lab_event(60, 2, xTaskGetTickCount(), accumulator++);
    vTaskDelay(4);
    lab_event(60, 2, xTaskGetTickCount(), accumulator);
    configASSERT(accumulator == initial + 1);
    lab_event(62, (unsigned)xTaskGetCurrentTaskHandle(), xTaskGetTickCount(), 3);
    vTaskDelete(NULL);
    configASSERT(0); /* Self-delete cannot return. */
}

static void controller(void *unused)
{
    (void)unused;
    TaskHandle_t self = xTaskGetCurrentTaskHandle();
    TaskHandle_t idle = xTaskGetIdleTaskHandle();
    configASSERT(self && idle && worker_handle);
    lab_event(40, (unsigned)idle, 0, 0);
    lab_event(40, (unsigned)self, 1, 0);
    sample(self, eRunning);
    sample(worker_handle, eReady);
    vTaskDelay(1);
    sample(worker_handle, eBlocked);
    lab_event(62, (unsigned)worker_handle, xTaskGetTickCount(), 1);
    vTaskSuspend(worker_handle);
    sample(worker_handle, eSuspended);
    lab_event(62, (unsigned)worker_handle, xTaskGetTickCount(), 2);
    vTaskResume(worker_handle);
    sample(worker_handle, eReady);
    vTaskDelay(1);
    /* Worker self-deleted; its handle may now be invalid. No state query. */
    worker_handle = NULL;
    lab_event(100, 1, initial+1, xTaskGetTickCount());
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(xTaskCreate(worker,"worker",256,(void *)&initial,2,&worker_handle)==pdPASS);
    lab_event(40, (unsigned)worker_handle, 2, 0);
    configASSERT(xTaskCreate(controller,"controller",256,NULL,3,NULL)==pdPASS);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}
void vApplicationTickHook(void) {}
