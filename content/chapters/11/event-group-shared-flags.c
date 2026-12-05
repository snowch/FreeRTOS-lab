#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "event_groups.h"

#define BIT_SAMPLE 1
#define CLEAR_ON_EXIT 1
/* Set again later, or leave it disabled at zero. */
#define SECOND_SET_TICK 0
#define CAPTURE_TICKS 7

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned call, returned, snapshot, matched;
} WaitReport;

typedef struct {
    unsigned call, returned, snapshot, sampled_tick, sampled;
} SetReport;

static EventGroupHandle_t flags;
static TaskHandle_t high_handle, low_handle, setter_handle;
static TickType_t origin;
static WaitReport high_waits[2], low_wait;
static SetReport sets[2];
static unsigned set_count;
static volatile unsigned high_done, low_done, setter_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void wait_for_sample(WaitReport *r, unsigned id, TickType_t wait)
{
    lab_event(113, id, BIT_SAMPLE, CLEAR_ON_EXIT); /* Any of one bit. */
    r->call = xTaskGetTickCount();
    lab_event(111, id, r->call, 400 + wait);
    EventBits_t snapshot = xEventGroupWaitBits(flags, BIT_SAMPLE,
                                               CLEAR_ON_EXIT, pdFALSE, wait);
    r->returned = xTaskGetTickCount();
    r->snapshot = snapshot;
    lab_event(112, id, r->returned, snapshot);
    r->matched = (snapshot & BIT_SAMPLE) != 0;
}

static void high(void *parameter)
{
    (void)parameter;
    wait_for_sample(&high_waits[0], 101, 5);
    vTaskDelay(1);
    wait_for_sample(&high_waits[1], 102, 2);
    high_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void low(void *parameter)
{
    (void)parameter;
    wait_for_sample(&low_wait, 201, 5);
    low_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void set_sample(void)
{
    unsigned index = set_count;
    SetReport *r = &sets[index];
    unsigned id = 301 + index;
    lab_event(113, id, BIT_SAMPLE, 0);
    r->call = xTaskGetTickCount();
    lab_event(111, id, r->call, 200);
    r->snapshot = xEventGroupSetBits(flags, BIT_SAMPLE);
    r->returned = xTaskGetTickCount();
    lab_event(112, id, r->returned, r->snapshot);
    r->sampled = xEventGroupGetBits(flags);
    r->sampled_tick = xTaskGetTickCount();
    lab_event(115, id, r->sampled_tick, r->sampled);
    ++set_count;
}

static void setter(void *parameter)
{
    (void)parameter;
    wait_until(2);
    set_sample();
    if (SECOND_SET_TICK != 0) {
        wait_until(SECOND_SET_TICK);
        set_sample();
    }
    setter_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static const char *state_name(eTaskState state)
{
    switch (state) {
        case eReady: return "Ready";
        case eBlocked: return "Blocked";
        case eRunning: return "Running";
        case eSuspended: return "Suspended";
        default: return "Other";
    }
}

static void print_wait(const char *name, const WaitReport *r)
{
    printf("%s: call %u, return %u; returned mask %u; %s\n",
           name, r->call, r->returned, r->snapshot,
           r->matched ? "condition met" : "condition not met");
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    unsigned initial = xEventGroupGetBits(flags);
    configASSERT(initial == 0);
    lab_event(115, 0, origin, initial);
    wait_until(1);
    eTaskState high_state = eTaskGetState(high_handle);
    eTaskState low_state = eTaskGetState(low_handle);
    unsigned mid_bits = xEventGroupGetBits(flags);
    unsigned sample_tick = xTaskGetTickCount();
    lab_event(61, (unsigned)high_handle, sample_tick, (unsigned)high_state);
    lab_event(61, (unsigned)low_handle, sample_tick, (unsigned)low_state);
    lab_event(115, 0, sample_tick, mid_bits);
    wait_until(CAPTURE_TICKS);
    configASSERT(high_done && low_done && setter_done);
    unsigned final = xEventGroupGetBits(flags);
    unsigned horizon = xTaskGetTickCount();
    lab_event(115, 0, horizon, final);
    unsigned matched = high_waits[0].matched + low_wait.matched + high_waits[1].matched;
    lab_trace_seal(horizon);

    printf("Shared SAMPLE bit; clear on exit: %u; second set tick: %u (0 = off)\n",
           (unsigned)CLEAR_ON_EXIT, (unsigned)SECOND_SET_TICK);
    printf("Initial group bits: %u\n", initial);
    printf("Observer tick %u: High %s, Low %s; group bits %u\n",
           sample_tick, state_name(high_state), state_name(low_state), mid_bits);
    for (unsigned i = 0; i < set_count; ++i)
        printf("Set %u: call %u, return %u; offered mask 1; returned mask %u; sampled group bits %u\n",
               i + 1, sets[i].call, sets[i].returned, sets[i].snapshot, sets[i].sampled);
    print_wait("High Wait 1", &high_waits[0]);
    print_wait("Low Wait 1", &low_wait);
    print_wait("High Wait 2", &high_waits[1]);
    printf("Setter calls: %u; matching waits: %u / 3\n", set_count, matched);
    printf("Final group bits: %u\n", final);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, set_count + 3, matched, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t observer_handle;
    configASSERT(BIT_SAMPLE == 1);
    configASSERT(CLEAR_ON_EXIT == 0 || CLEAR_ON_EXIT == 1);
    configASSERT(SECOND_SET_TICK == 0 || SECOND_SET_TICK == 4);
    configASSERT(CAPTURE_TICKS == 7);
    flags = xEventGroupCreate();
    configASSERT(flags != NULL);
    configASSERT(xTaskCreate(high, "High", 256, NULL, 3, &high_handle) == pdPASS);
    configASSERT(xTaskCreate(low, "Low", 256, NULL, 2, &low_handle) == pdPASS);
    configASSERT(xTaskCreate(setter, "Setter", 256, NULL, 1, &setter_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)high_handle, 1, 0);
    lab_event(40, (unsigned)low_handle, 2, 0);
    lab_event(40, (unsigned)setter_handle, 3, 0);
    lab_event(40, (unsigned)observer_handle, 4, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
