#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

#define WORK_INSIDE_LOCK 1
#define PREPARE_TICKS 4
#define MEDIUM_END_TICK 6
#define CAPTURE_TICKS 10

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned count, checksum;
} Record;

typedef struct {
    unsigned requested, entered, committed, leaving, finished, acquired;
    Record after;
} Job;

typedef struct {
    unsigned tick, base, effective;
    eTaskState state;
} Sample;

static SemaphoreHandle_t lock;
static TaskHandle_t low_handle;
static TickType_t origin;
static Record record;
static Job jobs[2];
static Sample samples[4];
static unsigned preparation_start, preparation_end;
static unsigned medium_start, medium_end;
static volatile unsigned done[3];

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static unsigned mark(unsigned tag, unsigned phase)
{
    unsigned tick = xTaskGetTickCount();
    lab_event(122, tag, tick, phase);
    return tick;
}

static unsigned preparation_mark(unsigned phase)
{
    unsigned tick = xTaskGetTickCount();
    lab_event(124, 1, tick, phase);
    return tick;
}

/* Independent local work: no read of the shared record is needed here.
   Delay represents bounded preparation, not measured computation time. */
static unsigned prepare(void)
{
    preparation_start = preparation_mark(1);
    vTaskDelay(PREPARE_TICKS);
    preparation_end = preparation_mark(2);
    return 2;
}

static void update_job(unsigned tag)
{
    Job *r = &jobs[tag - 1];
    unsigned contribution = 3; /* High has its own contribution ready. */
    if (tag == 1) {
        if (!WORK_INSIDE_LOCK) contribution = prepare();
    }

    r->requested = mark(tag, 1);
    if (xSemaphoreTake(lock, 8) != pdPASS) {
        r->finished = mark(tag, 5);
        return; /* No protected access or Give. */
    }
    r->acquired = 1;
    r->entered = mark(tag, 2);
    if (tag == 1) {
        if (WORK_INSIDE_LOCK) contribution = prepare();
    }

    /* Keep the dependent read, update and invariant inside the same mutex. */
    configASSERT(record.checksum == 2 * record.count);
    record.count += contribution;
    record.checksum = 2 * record.count;
    r->after.count = record.count;
    r->after.checksum = record.checksum;
    r->committed = xTaskGetTickCount();
    lab_event(124, tag, r->committed, 3);
    lab_event(127, tag, r->after.count, r->after.checksum);
    r->leaving = mark(tag, 3);
    BaseType_t ok = xSemaphoreGive(lock);
    configASSERT(ok == pdPASS);
    r->finished = mark(tag, 4);
}

static void low(void *parameter)
{
    (void)parameter;
    update_job(1);
    done[0] = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void high(void *parameter)
{
    (void)parameter;
    wait_until(1);
    update_job(2);
    unsigned complete = jobs[1].finished;
    lab_event(126, 2, complete, jobs[1].acquired && complete <= origin + 3);
    done[1] = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void medium(void *parameter)
{
    (void)parameter;
    wait_until(2);
    medium_start = mark(3, 1);
    while (xTaskGetTickCount() < origin + MEDIUM_END_TICK) {}
    medium_end = mark(3, 3);
    done[2] = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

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

static void observe(Sample *s)
{
    s->state = eTaskGetState(low_handle);
    s->base = uxTaskBasePriorityGet(low_handle);
    s->effective = uxTaskPriorityGet(low_handle);
    s->tick = xTaskGetTickCount();
    lab_event(61, (unsigned)low_handle, s->tick, (unsigned)s->state);
    lab_event(123, s->tick, s->base, s->effective);
}

static void print_job(const char *name, const Job *r)
{
    if (!r->acquired) {
        printf("%s: request %u; failed at %u; wait %u\n", name,
               r->requested, r->finished, r->finished - r->requested);
        return;
    }
    printf("%s: request %u; enter %u; commit %u; leave %u; finish %u\n",
           name, r->requested, r->entered, r->committed, r->leaving, r->finished);
    printf("%s: wait %u; observed hold %u; record count %u; checksum %u\n", name,
           r->entered - r->requested, r->leaving - r->entered, r->after.count, r->after.checksum);
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    lab_event(125, 2, origin + 1, origin + 3);
    observe(&samples[0]);
    wait_until(2);
    observe(&samples[1]);
    wait_until(3);
    observe(&samples[2]);
    wait_until(CAPTURE_TICKS);
    configASSERT(done[0] && done[1] && done[2]);
    observe(&samples[3]);
    /* Both jobs are now parked. No owner can still change the record. */
    Record final = {record.count, record.checksum};
    configASSERT(final.checksum == 2 * final.count);
    configASSERT(final.count == 2 * jobs[0].acquired + 3 * jobs[1].acquired);
    lab_event(127, 0, final.count, final.checksum);
    const Job *h = &jobs[1];
    unsigned high_wait = (h->acquired ? h->entered : h->finished) - h->requested;
    unsigned on_time = h->acquired && h->finished <= origin + 3;
    unsigned horizon = samples[3].tick;
    lab_trace_seal(horizon);

    printf("Preparation: %s mutex; delay %u ticks\n",
           WORK_INSIDE_LOCK ? "inside" : "before", (unsigned)PREPARE_TICKS);
    printf("Low preparation: start %u; finish %u\n", preparation_start, preparation_end);
    for (unsigned i = 0; i < 4; ++i)
        printf("Observer tick %u: Low %s; base %u; effective %u\n",
               samples[i].tick, state_name(samples[i].state), samples[i].base, samples[i].effective);
    print_job("Low", &jobs[0]);
    print_job("High", h);
    printf("Medium: start %u; end %u\n", medium_start, medium_end);
    printf("High planned release %u; due %u; %s at %u; %s\n",
           (unsigned)(origin + 1), (unsigned)(origin + 3),
           h->acquired ? "complete" : "failed", h->finished, on_time ? "on time" : "missed");
    printf("Final record: count %u; checksum %u\n", final.count, final.checksum);
    lab_event(100, high_wait, final.count, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t high_handle, medium_handle, observer_handle;
    configASSERT(WORK_INSIDE_LOCK == 0 || WORK_INSIDE_LOCK == 1);
    configASSERT(PREPARE_TICKS >= 2 && PREPARE_TICKS <= 5);
    configASSERT(MEDIUM_END_TICK == 6);
    configASSERT(CAPTURE_TICKS == 10);
    lock = xSemaphoreCreateMutex();
    configASSERT(lock != NULL);
    configASSERT(xTaskCreate(low, "Low", 256, NULL, 1, &low_handle) == pdPASS);
    configASSERT(xTaskCreate(high, "High", 256, NULL, 3, &high_handle) == pdPASS);
    configASSERT(xTaskCreate(medium, "Medium", 256, NULL, 2, &medium_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 320, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)low_handle, 1, 0);
    lab_event(40, (unsigned)high_handle, 2, 0);
    lab_event(40, (unsigned)medium_handle, 3, 0);
    lab_event(40, (unsigned)observer_handle, 4, 0);
    lab_event(120, 1, WORK_INSIDE_LOCK, PREPARE_TICKS);
    lab_event(121, 0, MEDIUM_END_TICK, CAPTURE_TICKS);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
