#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define BLOCK_BYTES 8192
#define ATTEMPT_LIMIT 12
#define RECOVERY_BYTES 1024

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);
static volatile unsigned malloc_failures;

void vApplicationMallocFailedHook(void)
{
    /* No allocation, waiting or console calls in the callback. */
    if (malloc_failures < 1000) ++malloc_failures;
}

typedef struct {
    unsigned free_bytes, minimum_bytes;
} HeapSample;

typedef struct {
    unsigned success, first, last;
    HeapSample heap;
} Attempt;

/* This one task owns all successfully allocated blocks. */
static void *owned[ATTEMPT_LIMIT];
static Attempt records[ATTEMPT_LIMIT];

static void sample_heap(unsigned stage, HeapSample *sample)
{
    sample->free_bytes = (unsigned)xPortGetFreeHeapSize();
    sample->minimum_bytes = (unsigned)xPortGetMinimumEverFreeHeapSize();
    lab_event(232, stage, sample->free_bytes, sample->minimum_bytes);
}

static unsigned largest_free(unsigned phase)
{
    HeapStats_t stats;
    vPortGetHeapStats(&stats);
    unsigned largest = (unsigned)stats.xSizeOfLargestFreeBlockInBytes;
    unsigned total = (unsigned)stats.xAvailableHeapSpaceInBytes;
    lab_event(243, phase, largest, total);
    configASSERT(largest <= total && total == (unsigned)xPortGetFreeHeapSize());
    return largest;
}

static void owner(void *parameter)
{
    (void)parameter;
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    HeapSample before;
    sample_heap(0, &before);
    unsigned largest_before = largest_free(0);
    unsigned initial_hook = malloc_failures;
    unsigned successes = 0, attempts = 0, failed = 0, checksum = 0;

    for (unsigned i = 0; i < ATTEMPT_LIMIT; ++i) {
        Attempt *record = &records[i];
        void *block = pvPortMalloc(BLOCK_BYTES);
        record->success = block != NULL;
        ++attempts;
        lab_event(238, attempts, BLOCK_BYTES, record->success);
        sample_heap(attempts, &record->heap);
        if (block == NULL) {
            failed = 1;
            break;                     /* Do not use a failed allocation. */
        }
        owned[successes++] = block;
        volatile unsigned char *bytes = block;
        bytes[0] = (unsigned char)(i + 1);
        bytes[BLOCK_BYTES - 1] = (unsigned char)(i + 2);
        record->first = bytes[0];
        record->last = bytes[BLOCK_BYTES - 1];
        checksum += record->first + record->last;
        lab_event(239, attempts, record->first, record->last);
    }
    unsigned guard = !failed && attempts == ATTEMPT_LIMIT;
    unsigned hook_delta = malloc_failures - initial_hook;
    lab_event(241, 0, hook_delta, guard);
    configASSERT(attempts == successes + failed && (failed || guard));
    configASSERT(hook_delta == failed);
    configASSERT(checksum == successes * (successes + 2));
    unsigned largest_after = largest_free(1);

    for (unsigned i = 0; i < successes; ++i) {
        configASSERT(owned[i] != NULL);
        vPortFree(owned[i]);
        owned[i] = NULL;                /* Never use or release it again. */
        lab_event(240, i + 1, (unsigned)xPortGetFreeHeapSize(),
                  (unsigned)xPortGetMinimumEverFreeHeapSize());
    }
    HeapSample restored;
    sample_heap(13, &restored);
    unsigned largest_restored = largest_free(2);
    configASSERT(restored.free_bytes == before.free_bytes);
    configASSERT(restored.minimum_bytes <= records[attempts - 1].heap.minimum_bytes);

    /* Check that a subsequent, small allocation works after cleanup. */
    void *recovery = pvPortMalloc(RECOVERY_BYTES);
    configASSERT(recovery != NULL);
    HeapSample recovery_heap;
    sample_heap(14, &recovery_heap);
    volatile unsigned char *small = recovery;
    small[0] = 17;
    small[RECOVERY_BYTES - 1] = 19;
    unsigned first = small[0], last = small[RECOVERY_BYTES - 1];
    lab_event(242, 0, first, last);
    vPortFree(recovery);
    recovery = NULL;
    HeapSample final;
    sample_heap(15, &final);
    configASSERT(first == 17 && last == 19);
    configASSERT(final.free_bytes == before.free_bytes);
    configASSERT(recovery_heap.free_bytes < restored.free_bytes);
    configASSERT(final.minimum_bytes <= restored.minimum_bytes);
    configASSERT(malloc_failures - initial_hook == hook_delta);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Configured RTOS heap: %u bytes (not total RAM)\n", (unsigned)configTOTAL_HEAP_SIZE);
    printf("Before attempts: free %u; minimum ever %u; largest free block %u bytes\n",
        before.free_bytes, before.minimum_bytes, largest_before);
    for (unsigned i = 0; i < attempts; ++i)
        printf("Attempt %u: request %u bytes; %s; free %u; minimum ever %u\n",
            i + 1, (unsigned)BLOCK_BYTES, records[i].success ? "allocated" : "NULL",
            records[i].heap.free_bytes, records[i].heap.minimum_bytes);
    printf("Successful allocations: %u / %u; NULL observed: %u; attempt guard reached: %u\n",
        successes, attempts, failed, guard);
    printf("Malloc-failed hook calls during attempts: %u; endpoint checksum %u\n", hook_delta, checksum);
    printf("Largest free block after attempts: %u bytes\n", largest_after);
    printf("After freeing %u owned blocks: free %u; minimum ever %u; largest free block %u bytes\n",
        successes, restored.free_bytes, restored.minimum_bytes, largest_restored);
    printf("Recovery allocation: %u bytes; endpoint checksum %u; free while allocated %u\n",
        (unsigned)RECOVERY_BYTES, first + last, recovery_heap.free_bytes);
    printf("After freeing recovery block: free %u; minimum ever %u bytes\n",
        final.free_bytes, final.minimum_bytes);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, successes, failed, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t task;
    configASSERT(BLOCK_BYTES >= 4096 && BLOCK_BYTES <= 16384);
    configASSERT(ATTEMPT_LIMIT == 12 && RECOVERY_BYTES == 1024);
    lab_event(237, BLOCK_BYTES, ATTEMPT_LIMIT, RECOVERY_BYTES);
    configASSERT(xTaskCreate(owner, "Owner", 512, NULL, 3, &task) == pdPASS);
    lab_event(40, (unsigned)task, 1, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
