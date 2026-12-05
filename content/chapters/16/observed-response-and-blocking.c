#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

#define HOLD_END_TICK 4
#define WORK_LIMIT 100000
#define RELEASE_TICK 1
#define RELATIVE_DEADLINE 3
#define HIGH_WAIT 8
#define CAPTURE_TICK 9

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned call, returned, success;
} Operation;

static SemaphoreHandle_t lock;
static TaskHandle_t low_handle, high_handle;
static TickType_t origin;
static volatile unsigned low_done, high_done;
static Operation low_take, low_give, high_take, high_give;
static unsigned actual_release, work_start, work_end, iterations, reached;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static unsigned take_lock(unsigned id, Operation *record, TickType_t wait)
{
    record->call = xTaskGetTickCount();
    lab_event(253, id, record->call, wait);
    record->success = xSemaphoreTake(lock, wait) == pdPASS;
    record->returned = xTaskGetTickCount();
    lab_event(254, id, record->returned, record->success);
    return record->success;
}

static unsigned give_lock(unsigned id, Operation *record)
{
    record->call = xTaskGetTickCount();
    lab_event(253, id, record->call, 0);
    record->success = xSemaphoreGive(lock) == pdPASS;
    record->returned = xTaskGetTickCount();
    lab_event(254, id, record->returned, record->success);
    return record->success;
}

static void low(void *parameter)
{
    (void)parameter;
    if (take_lock(101, &low_take, 0)) {
        /* Deliberate bounded delay with the mutex held, for diagnosis only. */
        wait_until(HOLD_END_TICK);
        unsigned given = give_lock(102, &low_give);
        configASSERT(given);
    }
    low_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void high(void *parameter)
{
    (void)parameter;
    wait_until(RELEASE_TICK);
    actual_release = xTaskGetTickCount();
    lab_event(255, 2, origin + RELEASE_TICK, actual_release);
    if (take_lock(201, &high_take, HIGH_WAIT)) {
        unsigned given = give_lock(202, &high_give);
        configASSERT(given);

        /* An elapsed-tick diagnostic, not a measured CPU-demand budget.
           Count work only if the target check is observed before the cap. */
        work_start = xTaskGetTickCount();
        unsigned target = work_start + 1;
        lab_event(258, 1, work_start, target);
        while (iterations < WORK_LIMIT) {
            if (xTaskGetTickCount() >= target) {
                reached = 1;
                break;
            }
            ++iterations;
        }
        work_end = xTaskGetTickCount();
        lab_event(258, 2, work_end, reached);
        lab_event(259, 2, iterations, reached);
        if (reached) lab_event(260, 2, work_end, origin + RELEASE_TICK + RELATIVE_DEADLINE);
    }
    high_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static const char *state_name(eTaskState state)
{
    if (state == eBlocked) return "Blocked";
    if (state == eReady) return "Ready";
    if (state == eRunning) return "Running";
    return "Other";
}

static void print_operation(const char *name, const Operation *record)
{
    printf("%s: call %u, return %u; %s\n", name, record->call,
        record->returned, record->success ? "success" : "failure");
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(252, 0, origin, WORK_LIMIT);
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    wait_until(2);
    unsigned base = uxTaskBasePriorityGet(low_handle);
    unsigned effective = uxTaskPriorityGet(low_handle);
    eTaskState low_state = eTaskGetState(low_handle);
    eTaskState high_state = eTaskGetState(high_handle);
    unsigned sampled = xTaskGetTickCount();
    lab_event(256, 1, sampled, base);
    lab_event(257, 1, sampled, effective);
    lab_event(61, (unsigned)low_handle, sampled, low_state);
    lab_event(61, (unsigned)high_handle, sampled, high_state);

    wait_until(CAPTURE_TICK);
    configASSERT(low_done && high_done);
    configASSERT(low_take.success && low_give.success &&
                 high_take.success && high_give.success);
    eTaskState low_final = eTaskGetState(low_handle);
    eTaskState high_final = eTaskGetState(high_handle);
    unsigned final_count = (unsigned)uxSemaphoreGetCount(lock);
    unsigned horizon = xTaskGetTickCount();
    lab_event(61, (unsigned)low_handle, horizon, low_final);
    lab_event(61, (unsigned)high_handle, horizon, high_final);
    lab_event(261, 0, horizon, final_count);
    configASSERT(low_final == eBlocked && high_final == eBlocked && final_count == 1);
    lab_trace_seal(horizon);

    unsigned planned_release = origin + RELEASE_TICK;
    unsigned due = planned_release + RELATIVE_DEADLINE;
    printf("Origin tick %u; planned hold end %u\n", (unsigned)origin, (unsigned)origin + HOLD_END_TICK);
    printf("High release: planned %u, actual %u; due %u\n",
        planned_release, actual_release, due);
    print_operation("Low Take", &low_take);
    print_operation("Low Give", &low_give);
    print_operation("High Take", &high_take);
    print_operation("High Give", &high_give);
    printf("Observer tick %u: Low %s, base %u, effective %u; High %s\n",
        sampled, state_name(low_state), base, effective, state_name(high_state));
    printf("Observed High Take wait interval (ticks): %u\n", high_take.returned - high_take.call);
    printf("High work: start %u, end %u; target reached %u; iterations %u\n",
        work_start, work_end, reached, iterations);
    if (reached) {
        printf("Completion: %u; nominal response %u ticks; actual-release response %u ticks; %s\n",
            work_end, work_end - planned_release, work_end - actual_release,
            work_end > due ? "missed deadline" : "on time");
    } else {
        puts("Work guard reached: no complete response observation");
    }
    printf("Mutex available at final sample: %u\n", final_count);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, reached, work_end, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t reporter;
    configASSERT(HOLD_END_TICK >= 2 && HOLD_END_TICK <= 5);
    configASSERT(WORK_LIMIT >= 1 && WORK_LIMIT <= 100000);
    configASSERT(RELEASE_TICK == 1 && RELATIVE_DEADLINE == 3 &&
                 HIGH_WAIT == 8 && CAPTURE_TICK == 9);
    lock = xSemaphoreCreateMutex();
    configASSERT(lock != NULL);
    lab_event(251, HOLD_END_TICK, RELEASE_TICK, RELATIVE_DEADLINE);
    configASSERT(xTaskCreate(low, "Low", 512, NULL, 1, &low_handle) == pdPASS);
    configASSERT(xTaskCreate(high, "High", 512, NULL, 3, &high_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 512, NULL, 4, &reporter) == pdPASS);
    lab_event(40, (unsigned)low_handle, 1, 0);
    lab_event(40, (unsigned)high_handle, 2, 0);
    lab_event(40, (unsigned)reporter, 3, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
