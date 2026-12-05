#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define START_COUNT 0
#define PROTECT_UPDATE 0
#define WORK_ITERATIONS 3000
#define RELEASE_TICKS 1
#define CAPTURE_TICKS 20

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned before, after, read_value, written_value;
} Update;

static volatile unsigned counter = START_COUNT;
static Update reports[2];
static volatile unsigned low_done, high_done;

/* Deliberately stretched diagnostic window; not a production critical section.
   Finite local work only: no timer polling or blocking inside the region. */
static void update(unsigned tag)
{
    Update *r = &reports[tag - 1];
    r->before = xTaskGetTickCount();
    lab_event(91, tag, r->before, 1);
    if (PROTECT_UPDATE) taskENTER_CRITICAL();

    unsigned local = counter;
    r->read_value = local;
    lab_event(92, tag, 1, local); /* application marker, no tick API here */
    if (tag == 1) {
        volatile unsigned work = 0;
        for (unsigned i = 0; i < WORK_ITERATIONS; ++i) work = work + 1;
    }
    unsigned next = local + 1;
    counter = next;
    r->written_value = next;
    lab_event(92, tag, 2, next);

    if (PROTECT_UPDATE) taskEXIT_CRITICAL();
    r->after = xTaskGetTickCount();
    lab_event(91, tag, r->after, 2);
}

static void low(void *parameter)
{
    (void)parameter;
    update(1);
    low_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void high(void *parameter)
{
    (void)parameter;
    vTaskDelay(RELEASE_TICKS);
    update(2);
    high_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void reporter(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    vTaskDelay(CAPTURE_TICKS);
    configASSERT(low_done && high_done);
    unsigned final_count = counter;
    configASSERT(final_count > START_COUNT && final_count <= START_COUNT + 2);
    if (PROTECT_UPDATE) configASSERT(final_count == START_COUNT + 2);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Initial count: %u; protect: %u; local work iterations: %u\n",
           (unsigned)START_COUNT, (unsigned)PROTECT_UPDATE, (unsigned)WORK_ITERATIONS);
    for (unsigned i = 0; i < 2; ++i) {
        Update *r = &reports[i];
        printf("%s: before tick %u; after tick %u; ", i == 0 ? "Low" : "High", r->before, r->after);
        printf("read %u; wrote %u\n", r->read_value, r->written_value);
    }
    printf("Intended increments: 2; observed increase: %u\n", final_count - START_COUNT);
    printf("Final count: %u\n", final_count);
    if (!PROTECT_UPDATE && final_count == START_COUNT + 1) {
        puts("Lost update observed.");
    } else if (!PROTECT_UPDATE) {
        puts("No lost update observed; this capture alone does not prove safety.");
    } else {
        puts("Both protected increments preserved.");
    }
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, 2, final_count, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    configASSERT(START_COUNT >= 0 && START_COUNT <= 1000);
    configASSERT(PROTECT_UPDATE == 0 || PROTECT_UPDATE == 1);
    configASSERT(WORK_ITERATIONS >= 10 && WORK_ITERATIONS <= 6000);
    configASSERT(RELEASE_TICKS >= 1 && RELEASE_TICKS <= 4);
    configASSERT(CAPTURE_TICKS == 20);
    TaskHandle_t low_handle, high_handle, reporter_handle;
    configASSERT(xTaskCreate(low, "Low", 256, NULL, 2, &low_handle) == pdPASS);
    configASSERT(xTaskCreate(high, "High", 256, NULL, 3, &high_handle) == pdPASS);
    configASSERT(xTaskCreate(reporter, "Reporter", 256, NULL, 4, &reporter_handle) == pdPASS);
    lab_event(40, (unsigned)low_handle, 1, 0);
    lab_event(40, (unsigned)high_handle, 2, 0);
    lab_event(40, (unsigned)reporter_handle, 3, 0);
    lab_event(93, 0, START_COUNT, PROTECT_UPDATE);
    lab_event(94, 0, WORK_ITERATIONS, RELEASE_TICKS);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
