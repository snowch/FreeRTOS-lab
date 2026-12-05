#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define A_DELAY 3
#define B_DELAY 5
#define CAPTURE_TICKS 7
#define SAMPLE_COUNT 5

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned tag, delay;
} Arguments;

typedef struct {
    unsigned before, resumed;
    volatile unsigned finished;
} Record;

static const Arguments args[2] = {{1, A_DELAY}, {2, B_DELAY}};
static Record records[2];
static TaskHandle_t workers[2], reporter_handle;
static const unsigned offsets[SAMPLE_COUNT] = {0, 1, 3, 4, 5};
static unsigned sample_ticks[SAMPLE_COUNT][2];
static eTaskState sample_states[SAMPLE_COUNT][2];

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

static void worker(void *parameter)
{
    const Arguments *arg = (const Arguments *)parameter;
    Record *r = &records[arg->tag - 1];
    r->before = xTaskGetTickCount();
    lab_event(63, arg->tag, r->before, 1);
    vTaskDelay(arg->delay);
    r->resumed = xTaskGetTickCount();
    lab_event(63, arg->tag, r->resumed, 2);
    r->finished = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void wait_until(unsigned target)
{
    unsigned now = xTaskGetTickCount();
    if (target > now) vTaskDelay(target - now);
}

static void reporter(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    unsigned origin = xTaskGetTickCount();
    for (unsigned i = 0; i < SAMPLE_COUNT; ++i) {
        wait_until(origin + offsets[i]);
        for (unsigned j = 0; j < 2; ++j) {
            sample_ticks[i][j] = xTaskGetTickCount();
            sample_states[i][j] = eTaskGetState(workers[j]);
            lab_event(61, (unsigned)workers[j], sample_ticks[i][j], (unsigned)sample_states[i][j]);
        }
    }
    wait_until(origin + CAPTURE_TICKS);
    configASSERT(records[0].finished && records[1].finished);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    for (unsigned i = 0; i < SAMPLE_COUNT; ++i) {
        printf("A sampled %s at tick %u\n", state_name(sample_states[i][0]), sample_ticks[i][0]);
        printf("B sampled %s at tick %u\n", state_name(sample_states[i][1]), sample_ticks[i][1]);
    }
    for (unsigned i = 0; i < 2; ++i) {
        const char *name = i == 0 ? "A" : "B";
        printf("%s called delay at tick %u; resumed at tick %u\n", name, records[i].before, records[i].resumed);
    }
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, 2, SAMPLE_COUNT * 2, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(SAMPLE_COUNT == 5);
    configASSERT(CAPTURE_TICKS >= 7 && CAPTURE_TICKS <= 12);
    configASSERT(A_DELAY >= 1 && A_DELAY < CAPTURE_TICKS);
    configASSERT(B_DELAY >= 1 && B_DELAY < CAPTURE_TICKS);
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
