#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define A_INITIAL 10
#define A_INCREMENT 2
#define A_PERIOD_TICKS 2
#define B_INITIAL 100
#define B_INCREMENT 5
#define B_PERIOD_TICKS 3
#define SAMPLE_COUNT 3
#define CAPTURE_TICKS 10

/* Finish the timed capture before reporting its recorded values. */
extern void lab_trace_seal(unsigned tick);
extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);

typedef struct {
    unsigned initial;
    unsigned increment;
    TickType_t period;
    unsigned id;
} TaskArgs;

/* These objects remain alive for the entire program. */
static const TaskArgs args_a = {A_INITIAL, A_INCREMENT, A_PERIOD_TICKS, 1};
static const TaskArgs args_b = {B_INITIAL, B_INCREMENT, B_PERIOD_TICKS, 2};

typedef struct {
    unsigned tick, value;
} Sample;
static Sample samples[2][SAMPLE_COUNT];

static void delay_until(TickType_t target)
{
    TickType_t now = xTaskGetTickCount();
    configASSERT(now <= target);
    if (now < target)
        vTaskDelay(target - now);
    configASSERT(xTaskGetTickCount() == target);
}

static void worker(void *parameter)
{
    const TaskArgs *args = parameter;
    configASSERT(args != NULL);
    /* Each invocation has its own local value. */
    unsigned value = args->initial;
    TickType_t origin = xTaskGetTickCount();

    if (args->id == 1)
        lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);

    for (unsigned n = 0; n < SAMPLE_COUNT; ++n) {
        delay_until(origin + n * args->period);
        /* Accumulator checkpoint: task tag, tick, value. */
        samples[args->id - 1][n].tick = xTaskGetTickCount();
        samples[args->id - 1][n].value = value;
        lab_event(60, args->id, samples[args->id - 1][n].tick, value);
        value += args->increment;
    }

    if (args->id == 1) {
        delay_until(origin + CAPTURE_TICKS);
        /* End the browser capture after both tasks' samples. */
        unsigned horizon = xTaskGetTickCount();
        lab_trace_seal(horizon);
        for (unsigned i = 0; i < 2; ++i) {
            for (unsigned n = 0; n < SAMPLE_COUNT; ++n) {
                const Sample *sample = &samples[i][n];
                printf("Task %c: tick %u, value %u\n",
                       i == 0 ? 'A' : 'B', sample->tick, sample->value);
            }
        }
        lab_event(100, 2 * SAMPLE_COUNT, 0, horizon);
    }

    /* Task entry functions must not return. */
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t a, b;
    configASSERT(A_PERIOD_TICKS > 0 && A_PERIOD_TICKS <= 4);
    configASSERT(B_PERIOD_TICKS > 0 && B_PERIOD_TICKS <= 4);
    configASSERT(xTaskCreate(worker, "A", 256, (void *)&args_a, 3, &a) == pdPASS);
    configASSERT(xTaskCreate(worker, "B", 256, (void *)&args_b, 2, &b) == pdPASS);
    lab_event(40, (unsigned)a, 1, 0);
    lab_event(40, (unsigned)b, 2, 0);
    vTaskStartScheduler();
    configASSERT(0); /* Unexpected scheduler return. */
    return 0;
}

void vApplicationTickHook(void) {}
