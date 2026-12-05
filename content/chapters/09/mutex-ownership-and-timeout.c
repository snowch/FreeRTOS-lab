#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

#define A_HOLD_TICKS 4
#define B_WAIT_TICKS 2
#define A_INCREMENT 2
#define B_INCREMENT 3
#define CAPTURE_TICKS 10

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned count, checksum;
} Record;

typedef struct {
    unsigned call, returned, success, sampled_tick, count;
} Operation;

static SemaphoreHandle_t lock;
static TaskHandle_t a_handle, b_handle;
static TickType_t origin;
static Record record; /* Access only under lock, or after both owners have parked. */
static Operation taken[2], given[2];
static Record before[2], after[2];
static volatile unsigned done[2];

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static BaseType_t mutex_call(Operation *r, unsigned id, unsigned give, TickType_t wait)
{
    r->call = xTaskGetTickCount();
    lab_event(82, id, r->call, (give ? 100 : 200) + wait);
    BaseType_t result = give ? xSemaphoreGive(lock) : xSemaphoreTake(lock, wait);
    r->returned = xTaskGetTickCount();
    r->success = result == pdPASS;
    lab_event(83, id, r->returned, r->success);
    r->count = uxSemaphoreGetCount(lock);
    r->sampled_tick = xTaskGetTickCount();
    lab_event(85, id, r->sampled_tick, r->count);
    return result;
}

static void owned_update(unsigned index, unsigned increment, unsigned delay)
{
    unsigned operation = (index + 1) * 100;
    /* The caller reaches here only after a successful take of this mutex. */
    configASSERT(record.checksum == 2 * record.count);
    before[index].count = record.count;
    before[index].checksum = record.checksum;
    lab_event(95, operation + 1, before[index].count, before[index].checksum);
    record.count += increment;
    /* Intentionally stretch the owning interval for this diagnostic only.
       Do not hold a mutex across arbitrary I/O or indefinite waiting. */
    if (delay) vTaskDelay(delay);
    record.checksum = 2 * record.count;
    after[index].count = record.count;
    after[index].checksum = record.checksum;
    lab_event(95, operation + 2, after[index].count, after[index].checksum);
    configASSERT(mutex_call(&given[index], operation + 2, 1, 0) == pdPASS);
    /* A successful give ends ownership, even if another task runs before it returns. */
}

static void owner(void *parameter)
{
    (void)parameter;
    configASSERT(mutex_call(&taken[0], 101, 0, 0) == pdPASS);
    owned_update(0, A_INCREMENT, A_HOLD_TICKS);
    done[0] = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void contender(void *parameter)
{
    (void)parameter;
    wait_until(1);
    if (mutex_call(&taken[1], 201, 0, B_WAIT_TICKS) == pdPASS)
        owned_update(1, B_INCREMENT, 0);
    /* On timeout B does not read the protected record or give the mutex. */
    done[1] = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static const char *state_name(eTaskState state)
{
    switch (state) {
        case eBlocked: return "Blocked";
        case eReady: return "Ready";
        case eRunning: return "Running";
        case eSuspended: return "Suspended";
        default: return "Other";
    }
}

static void print_operation(const char *name, const char *operation, const Operation *r)
{
    printf("%s %s: call %u, return %u; ", name, operation, r->call, r->returned);
    printf("elapsed %u; %s; sampled availability %u\n", r->returned - r->call,
           r->success ? "success" : "failure", r->count);
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    unsigned initial = uxSemaphoreGetCount(lock);
    configASSERT(initial == 1);
    lab_event(87, 0, origin, 1);
    lab_event(88, 0, origin, initial);
    wait_until(2);
    /* The observer does not read record while a worker may own the mutex. */
    eTaskState state = eTaskGetState(b_handle);
    unsigned available = uxSemaphoreGetCount(lock);
    unsigned sampled = xTaskGetTickCount();
    lab_event(61, (unsigned)b_handle, sampled, (unsigned)state);
    lab_event(88, 0, sampled, available);
    wait_until(CAPTURE_TICKS);
    configASSERT(done[0] && done[1]);
    unsigned final_available = uxSemaphoreGetCount(lock);
    configASSERT(final_available == 1);
    Record final;
    final.count = record.count;
    final.checksum = record.checksum;
    configASSERT(final.checksum == 2 * final.count);
    unsigned completed = taken[0].success + taken[1].success;
    unsigned released = given[0].success + (taken[1].success ? given[1].success : 0);
    configASSERT(completed == released);
    unsigned horizon = xTaskGetTickCount();
    lab_event(95, 0, final.count, final.checksum);
    lab_event(88, 0, horizon, final_available);
    lab_trace_seal(horizon);

    printf("Initial mutex availability: %u\n", initial);
    printf("Observer tick %u: B %s; availability %u\n", sampled, state_name(state), available);
    const char *names[] = {"A", "B"};
    for (unsigned i = 0; i < 2; ++i) {
        print_operation(names[i], "Take", &taken[i]);
        if (taken[i].success) {
            printf("%s owned before: count %u; checksum %u\n", names[i], before[i].count, before[i].checksum);
            printf("%s owned before release: count %u; checksum %u\n", names[i], after[i].count, after[i].checksum);
            print_operation(names[i], "Give", &given[i]);
        } else printf("%s did not acquire the mutex; no protected access or Give\n", names[i]);
    }
    printf("Successful acquisitions: %u / 2; same-task releases: %u\n", completed, released);
    printf("Final record: count %u; checksum %u\n", final.count, final.checksum);
    printf("Final mutex availability: %u\n", final_available);
    lab_event(100, 2 + completed, completed + released, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t observer_handle;
    configASSERT(A_HOLD_TICKS >= 2 && A_HOLD_TICKS <= 4);
    configASSERT(B_WAIT_TICKS >= 1 && B_WAIT_TICKS <= 5);
    configASSERT(A_INCREMENT >= 1 && A_INCREMENT <= 8 && B_INCREMENT >= 1 && B_INCREMENT <= 8);
    configASSERT(CAPTURE_TICKS >= 10 && CAPTURE_TICKS <= 14);
    lock = xSemaphoreCreateMutex();
    configASSERT(lock != NULL);
    /* A is higher priority than B. This is contention, not priority inversion. */
    configASSERT(xTaskCreate(owner, "A", 256, NULL, 3, &a_handle) == pdPASS);
    configASSERT(xTaskCreate(contender, "B", 256, NULL, 2, &b_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)a_handle, 1, 0);
    lab_event(40, (unsigned)b_handle, 2, 0);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
