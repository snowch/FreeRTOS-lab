#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define A_PRIORITY 2
#define B_PRIORITY 1

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

static TaskHandle_t a_handle, b_handle, controller_handle;
static const unsigned a_id = 1, b_id = 2;
static unsigned order[2], checkpoint_tick[2];
static volatile unsigned order_count;

static const char *state_name(eTaskState state)
{
    switch (state) {
        case eReady: return "Ready";
        case eRunning: return "Running";
        case eBlocked: return "Blocked";
        default: return "Other";
    }
}

static void worker(void *parameter)
{
    unsigned id = *(const unsigned *)parameter;
    /* Protect just the ordered log from interleaving. The short critical
       section ends before either worker blocks. We study protection later. */
    taskENTER_CRITICAL();
    unsigned tick = xTaskGetTickCount();
    configASSERT(order_count < 2);
    order[order_count] = id;
    checkpoint_tick[order_count++] = tick;
    lab_event(63, id, tick, 1);
    taskEXIT_CRITICAL();
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void controller(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    /* Observe actual states and priorities while this controller runs. */
    unsigned a_tick = xTaskGetTickCount();
    eTaskState a_state = eTaskGetState(a_handle);
    unsigned a_priority = uxTaskPriorityGet(a_handle);
    lab_event(61, (unsigned)a_handle, a_tick, (unsigned)a_state);
    unsigned b_tick = xTaskGetTickCount();
    eTaskState b_state = eTaskGetState(b_handle);
    unsigned b_priority = uxTaskPriorityGet(b_handle);
    lab_event(61, (unsigned)b_handle, b_tick, (unsigned)b_state);

    /* Allow the actual scheduler to select both eligible workers. */
    for (unsigned waits = 0; waits < 5 && order_count < 2; ++waits)
        vTaskDelay(1);
    configASSERT(order_count == 2);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);
    printf("A priority %u; sampled %s at tick %u\n",
           a_priority, state_name(a_state), a_tick);
    printf("B priority %u; sampled %s at tick %u\n",
           b_priority, state_name(b_state), b_tick);
    printf("First checkpoint: %s at tick %u\n",
           order[0] == a_id ? "A" : "B", checkpoint_tick[0]);
    printf("Second checkpoint: %s at tick %u\n",
           order[1] == a_id ? "A" : "B", checkpoint_tick[1]);
    lab_event(100, order_count, 2, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(A_PRIORITY >= 1 && A_PRIORITY <= 3);
    configASSERT(B_PRIORITY >= 1 && B_PRIORITY <= 3);
    configASSERT(xTaskCreate(worker, "A", 256, (void *)&a_id,
                             A_PRIORITY, &a_handle) == pdPASS);
    configASSERT(xTaskCreate(worker, "B", 256, (void *)&b_id,
                             B_PRIORITY, &b_handle) == pdPASS);
    configASSERT(xTaskCreate(controller, "Controller", 256, NULL,
                             4, &controller_handle) == pdPASS);
    lab_event(40, (unsigned)a_handle, 1, 0);
    lab_event(40, (unsigned)b_handle, 2, 0);
    lab_event(40, (unsigned)controller_handle, 3, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
