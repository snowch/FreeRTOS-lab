#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define A_PRIORITY 2
#define B_PRIORITY 2
#define BUSY_TICKS 4
#define CAPTURE_TICKS 5

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned first, finish, count;
    unsigned ticks[BUSY_TICKS];
    volatile unsigned done;
} WorkerLog;

static const unsigned a_id = 1, b_id = 2;
static TickType_t origin;
static WorkerLog a_log, b_log;

static void worker(void *parameter)
{
    unsigned id = *(const unsigned *)parameter;
    WorkerLog *log = id == a_id ? &a_log : &b_log;
    TickType_t now = xTaskGetTickCount();
    log->first = now - origin;
    lab_event(63, id, now, 0);
    /* At most the first observed busy-loop checkpoint in each tick. */
    unsigned last = BUSY_TICKS;
    volatile unsigned spins = 0;
    for (;;) {
        now = xTaskGetTickCount();
        unsigned elapsed = now - origin;
        if (elapsed >= BUSY_TICKS)
            break;
        if (elapsed != last) {
            configASSERT(log->count < BUSY_TICKS);
            log->ticks[log->count++] = elapsed;
            last = elapsed;
            lab_event(63, id, now, 1);
        }
        ++spins;
    }
    now = xTaskGetTickCount();
    log->finish = now - origin;
    lab_event(63, id, now, 2);
    log->done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void report(const char *name, const WorkerLog *log)
{
    printf("%s first tick %u\n", name, log->first);
    for (unsigned i = 0; i < log->count; ++i)
        printf("%s busy-loop checkpoint at tick %u\n", name, log->ticks[i]);
    printf("%s finished at tick %u\n", name, log->finish);
}

static void controller(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    /* Both workers can compete only after the controller blocks. */
    vTaskDelay(CAPTURE_TICKS);
    for (unsigned waits = 0; waits < 4 && (!a_log.done || !b_log.done); ++waits)
        vTaskDelay(1);
    configASSERT(a_log.done && b_log.done);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);
    printf("Capture origin tick %u; busy-loop times are offsets in ticks\n", (unsigned)origin);
    printf("A priority %u; B priority %u\n", (unsigned)A_PRIORITY, (unsigned)B_PRIORITY);
    report("A", &a_log);
    report("B", &b_log);
    printf("Busy-loop checkpoints: A %u; B %u\n", a_log.count, b_log.count);
    lab_event(100, a_log.count, b_log.count, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t a_handle, b_handle, controller_handle;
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
