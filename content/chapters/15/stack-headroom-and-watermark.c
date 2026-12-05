#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define LOCAL_WORDS 16
#define STACK_WORDS 512

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);
static TaskHandle_t worker_handle;
static TickType_t origin;
static volatile unsigned malloc_failures, worker_done;
static unsigned checksum;

void vApplicationMallocFailedHook(void)
{
    if (malloc_failures < 1000) ++malloc_failures;
}

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static unsigned scratch_sum(void)
{
    /* Bounded automatic storage; initialize and read every element. */
    volatile unsigned local[LOCAL_WORDS];
    unsigned sum = 0;
    for (unsigned i = 0; i < LOCAL_WORDS; ++i) local[i] = i + 1;
    for (unsigned i = 0; i < LOCAL_WORDS; ++i) sum += local[i];
    return sum;
}

static unsigned nested_work(void)
{
    /* Keep a local value alive across the nested call. */
    volatile unsigned tag = 0x12345678;
    unsigned result = scratch_sum();
    configASSERT(tag == 0x12345678);
    return result;
}

static void worker(void *parameter)
{
    (void)parameter;
    wait_until(2);
    checksum = nested_work();
    lab_event(245, 1, xTaskGetTickCount(), checksum);
    worker_done = 1;
    /* The observer still needs this task's valid handle. */
    for (;;) vTaskDelay(portMAX_DELAY);
}

static unsigned sample_worker(unsigned phase, unsigned *sampled_tick)
{
    eTaskState state = eTaskGetState(worker_handle);
    configASSERT(state == eBlocked);
    unsigned words = (unsigned)uxTaskGetStackHighWaterMark(worker_handle);
    *sampled_tick = xTaskGetTickCount();
    lab_event(61, (unsigned)worker_handle, *sampled_tick, (unsigned)state);
    lab_event(246, phase, *sampled_tick, words);
    return words;
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    unsigned tick_before, tick_after;
    wait_until(1);
    unsigned before = sample_worker(1, &tick_before);
    wait_until(4);
    configASSERT(worker_done);
    unsigned after = sample_worker(2, &tick_after);
    configASSERT(malloc_failures == 0 && after <= before &&
                 after > 0 && before <= STACK_WORDS);
    configASSERT(checksum == LOCAL_WORDS * (LOCAL_WORDS + 1) / 2);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Worker requested stack: %u words; sizeof(StackType_t): %u bytes\n",
        (unsigned)STACK_WORDS, (unsigned)sizeof(StackType_t));
    printf("Worker requested stack bytes: %u\n", (unsigned)(STACK_WORDS * sizeof(StackType_t)));
    printf("Local unsigned elements: %u; checksum %u\n", (unsigned)LOCAL_WORDS, checksum);
    printf("Before work (tick %u, Worker Blocked): %u unused stack words (%u bytes)\n",
        tick_before, before, (unsigned)(before * sizeof(StackType_t)));
    printf("After work (tick %u, Worker Blocked): %u unused stack words (%u bytes)\n",
        tick_after, after, (unsigned)(after * sizeof(StackType_t)));
    printf("Malloc-failed hook calls: %u\n", malloc_failures);
    puts("Watermark samples: minimum pattern-derived unused, not current free space");
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, before, after, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t reporter;
    configASSERT(LOCAL_WORDS >= 16 && LOCAL_WORDS <= 64);
    configASSERT(STACK_WORDS >= 384 && STACK_WORDS <= 512);
    lab_event(244, STACK_WORDS, LOCAL_WORDS, sizeof(StackType_t));
    configASSERT(xTaskCreate(worker, "Worker", STACK_WORDS, NULL, 2, &worker_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 512, NULL, 4, &reporter) == pdPASS);
    lab_event(40, (unsigned)worker_handle, 1, 0);
    lab_event(40, (unsigned)reporter, 2, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
