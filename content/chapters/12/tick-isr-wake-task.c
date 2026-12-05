#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define WORKER_PRIORITY 3
#define EVENT_TICK 2
#define BACKGROUND_END_TICK 6
#define WAIT_TICKS 8
#define CAPTURE_TICKS 9

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned call, returned, count, processed_tick, result;
} WorkReport;

typedef struct {
    unsigned tick;
    eTaskState state;
} Sample;

static TaskHandle_t worker_handle;
static volatile TickType_t origin;
/* One bounded ISR writer. The observer arms it with a short critical section
   after all handles exist, then reads the completed record after parking. */
static volatile unsigned armed, injected, injection_tick, wake_flag;
static WorkReport work;
static Sample samples[2];
static unsigned background_start, background_end, background_reached;
static volatile unsigned worker_done, background_done;

/* Deterministic application input, injected in the real kernel timer hook.
   No GPIO edge is generated. The hook must not block or perform task work. */
void vApplicationTickHook(void)
{
    if (!armed) return;
    TickType_t tick = xTaskGetTickCountFromISR();
    if (tick - origin != EVENT_TICK) return;
    armed = 0; /* One injection, not a repeating request. */

    BaseType_t woken = pdFALSE;
    lab_event(132, 0, tick, 1);
    lab_event(133, 1, tick, 0); /* One notification, no payload. */
    vTaskNotifyGiveFromISR(worker_handle, &woken);
    lab_event(135, 0, tick, woken != pdFALSE);
    lab_event(132, 0, tick, 2);
    injection_tick = tick;
    wake_flag = woken != pdFALSE;
    injected = 1;
    /* The enclosing timer handler processes the kernel's pending switch
       decision. Do not issue a second portYIELD_FROM_ISR here. */
}

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void worker(void *parameter)
{
    (void)parameter;
    work.call = xTaskGetTickCount();
    lab_event(136, 1, work.call, WAIT_TICKS);
    work.count = ulTaskNotifyTake(pdTRUE, WAIT_TICKS);
    work.returned = xTaskGetTickCount();
    lab_event(137, 1, work.returned, work.count);
    if (work.count) {
        /* The task, rather than the ISR, performs the application work. */
        work.result = work.count + 100;
        work.processed_tick = xTaskGetTickCount();
        lab_event(139, 1, work.processed_tick, work.result);
    }
    worker_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void background(void *parameter)
{
    (void)parameter;
    wait_until(1);
    background_start = xTaskGetTickCount();
    lab_event(140, 2, background_start, 1);
    /* Intentional eligible work: no masked interrupts or unbounded spin.
       Stop at the tick target or the independent iteration ceiling. */
    unsigned iterations;
    for (iterations = 0; iterations < 1000000; ++iterations) {
        if (xTaskGetTickCount() >= origin + BACKGROUND_END_TICK) break;
    }
    background_end = xTaskGetTickCount();
    /* Only an in-loop successful tick test exits before the ceiling. */
    background_reached = iterations < 1000000;
    lab_event(140, 2, background_end, 2);
    lab_event(141, 2, iterations, background_reached);
    background_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static const char *state_name(eTaskState state)
{
    switch (state) {
        case eReady: return "Ready";
        case eRunning: return "Running";
        case eBlocked: return "Blocked";
        case eSuspended: return "Suspended";
        default: return "Other";
    }
}

static void observe(Sample *s)
{
    s->state = eTaskGetState(worker_handle);
    s->tick = xTaskGetTickCount();
    lab_event(61, (unsigned)worker_handle, s->tick, (unsigned)s->state);
}

static void observer(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    taskENTER_CRITICAL();
    origin = xTaskGetTickCount();
    armed = 1;
    taskEXIT_CRITICAL();
    wait_until(1);
    observe(&samples[0]);
    wait_until(3);
    observe(&samples[1]);
    wait_until(CAPTURE_TICKS);
    configASSERT(worker_done && background_done && injected);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Fixture: timer tick hook; event offset %u; Worker priority %u\n",
           (unsigned)EVENT_TICK, (unsigned)WORKER_PRIORITY);
    for (unsigned i = 0; i < 2; ++i)
        printf("Observer tick %u: Worker %s\n", samples[i].tick, state_name(samples[i].state));
    printf("Hook: injection tick %u; higher-priority-task-woken %u\n", injection_tick, wake_flag);
    printf("Worker: take call %u, return %u; notification count %u\n",
           work.call, work.returned, work.count);
    if (work.count)
        printf("Worker: processed at tick %u; result %u\n", work.processed_tick, work.result);
    else
        puts("Worker: no notification obtained; no work processed");
    printf("Background: start %u, end %u; target reached %s\n",
           background_start, background_end, background_reached ? "yes" : "no");
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, work.count, work.result, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t background_handle, observer_handle;
    configASSERT(WORKER_PRIORITY == 1 || WORKER_PRIORITY == 3);
    configASSERT(EVENT_TICK >= 2 && EVENT_TICK <= 4);
    configASSERT(BACKGROUND_END_TICK >= 4 && BACKGROUND_END_TICK <= 7);
    configASSERT(EVENT_TICK < BACKGROUND_END_TICK);
    configASSERT(WAIT_TICKS == 8);
    configASSERT(CAPTURE_TICKS == 9);
    configASSERT(xTaskCreate(worker, "Worker", 256, NULL, WORKER_PRIORITY, &worker_handle) == pdPASS);
    configASSERT(xTaskCreate(background, "Background", 256, NULL, 2, &background_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 320, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)worker_handle, 1, 0);
    lab_event(40, (unsigned)background_handle, 2, 0);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    lab_event(130, 0, EVENT_TICK, BACKGROUND_END_TICK);
    lab_event(131, 0, WORKER_PRIORITY, CAPTURE_TICKS);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}
