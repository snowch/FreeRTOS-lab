#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define A_BASE 10
#define B_BASE 100
#define A_DELAY_TICKS 3
#define B_DELAY_TICKS 1
#define CAPTURE_TICKS 6

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned tag, base, delay;
} Arguments;

typedef struct {
    unsigned outer_tick, outer_local;
    unsigned nested_tick, scratch_before;
    unsigned resume_tick, scratch_after;
    unsigned return_tick, result;
    volatile unsigned finished;
} Record;

static const Arguments args[2] = {{1, A_BASE, A_DELAY_TICKS}, {2, B_BASE, B_DELAY_TICKS}};
static Record records[2];
static TaskHandle_t workers[2], reporter_handle;

static unsigned pause_and_adjust(const Arguments *arg, unsigned input, Record *r)
{
    /* Automatic storage: each invocation has its own scratch. */
    volatile unsigned scratch = input * 2;
    r->nested_tick = xTaskGetTickCount();
    r->scratch_before = scratch;
    lab_event(76, arg->tag, r->nested_tick, r->scratch_before);

    /* The task blocks inside this call chain, not just at task entry. */
    vTaskDelay(arg->delay);

    r->resume_tick = xTaskGetTickCount();
    r->scratch_after = scratch;
    lab_event(77, arg->tag, r->resume_tick, r->scratch_after);
    return scratch + 1;
}

static unsigned calculate(const Arguments *arg, Record *r)
{
    unsigned outer = arg->base + 5;
    r->outer_tick = xTaskGetTickCount();
    r->outer_local = outer;
    lab_event(75, arg->tag, r->outer_tick, outer);
    unsigned adjusted = pause_and_adjust(arg, outer, r);
    return outer + adjusted;
}

static void worker(void *parameter)
{
    const Arguments *arg = (const Arguments *)parameter;
    Record *r = &records[arg->tag - 1];
    r->result = calculate(arg, r);
    r->return_tick = xTaskGetTickCount();
    lab_event(78, arg->tag, r->return_tick, r->result);
    r->finished = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void reporter(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    vTaskDelay(CAPTURE_TICKS);
    configASSERT(records[0].finished && records[1].finished);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    for (unsigned i = 0; i < 2; ++i) {
        const char *name = i == 0 ? "A" : "B";
        const Record *r = &records[i];
        printf("%s outer local: %u at tick %u\n", name, r->outer_local, r->outer_tick);
        printf("%s nested before delay: %u at tick %u\n", name, r->scratch_before, r->nested_tick);
        printf("%s nested after delay: %u at tick %u\n", name, r->scratch_after, r->resume_tick);
        printf("%s returned result: %u at tick %u\n", name, r->result, r->return_tick);
    }
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, 2, 0, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(A_BASE >= 0 && A_BASE <= 1000);
    configASSERT(B_BASE >= 0 && B_BASE <= 1000);
    configASSERT(CAPTURE_TICKS >= 3 && CAPTURE_TICKS <= 10);
    configASSERT(A_DELAY_TICKS >= 1 && A_DELAY_TICKS < CAPTURE_TICKS);
    configASSERT(B_DELAY_TICKS >= 1 && B_DELAY_TICKS < CAPTURE_TICKS);
    configASSERT(xTaskCreate(worker, "A", 256, (void *)&args[0], 3, &workers[0]) == pdPASS);
    configASSERT(xTaskCreate(worker, "B", 256, (void *)&args[1], 2, &workers[1]) == pdPASS);
    configASSERT(xTaskCreate(reporter, "Reporter", 256, NULL, 4, &reporter_handle) == pdPASS);
    lab_event(40, (unsigned)workers[0], 1, 0);
    lab_event(40, (unsigned)workers[1], 2, 0);
    lab_event(40, (unsigned)reporter_handle, 3, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
