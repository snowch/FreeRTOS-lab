#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

#define LOCK_MODE 1
#define HOLD_TICKS 3
#define MEDIUM_END_TICK 6
#define CAPTURE_TICKS 10

/* LOCK_MODE: 0 = no protection, 1 = binary gate, 2 = ordinary mutex. */
extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned requested, entered, leaving, finished, admitted;
} Interval;

typedef struct {
    unsigned tick, base, effective;
    eTaskState state;
} Sample;

static SemaphoreHandle_t lock;
static TaskHandle_t low_handle;
static TickType_t origin;
static Interval workers[2];
static Sample samples[4];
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

static void use_interval(unsigned tag, TickType_t wait, TickType_t delay)
{
    Interval *r = &workers[tag - 1];
    r->requested = mark(tag, 1);
    if (LOCK_MODE && xSemaphoreTake(lock, wait) != pdPASS) {
        r->finished = mark(tag, 5);
        return; /* No access or Give after failed Take. */
    }
    r->admitted = 1; /* Successful Take, or intentionally unprotected entry. */
    r->entered = mark(tag, 2);

    /* This is intentionally only private service delay. In mode 0 the
       intervals may overlap, but there is no shared resource payload. */
    if (delay) vTaskDelay(delay);

    r->leaving = mark(tag, 3);
    if (LOCK_MODE) {
        BaseType_t ok = xSemaphoreGive(lock);
        configASSERT(ok == pdPASS);
    }
    /* The other task may execute before this Give has returned. */
    r->finished = mark(tag, 4);
}

static void low(void *parameter)
{
    (void)parameter;
    use_interval(1, 0, HOLD_TICKS);
    done[0] = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void high(void *parameter)
{
    (void)parameter;
    wait_until(1);
    use_interval(2, 8, 0);
    done[1] = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void medium(void *parameter)
{
    (void)parameter;
    wait_until(2);
    medium_start = mark(3, 1);
    /* Intentionally eligible work; the absolute end bounds this diagnostic. */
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

static void print_interval(const char *name, const Interval *r)
{
    if (!r->admitted) {
        printf("%s: request %u; failed at %u; wait %u\n", name,
               r->requested, r->finished, r->finished - r->requested);
        return;
    }
    printf("%s: request %u; enter %u; leave %u; finish %u; wait %u\n", name,
           r->requested, r->entered, r->leaving, r->finished, r->entered - r->requested);
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    observe(&samples[0]);
    wait_until(2);
    observe(&samples[1]);
    wait_until(3);
    observe(&samples[2]);
    wait_until(CAPTURE_TICKS);
    configASSERT(done[0] && done[1] && done[2]);
    observe(&samples[3]);
    unsigned horizon = samples[3].tick;
    const Interval *h = &workers[1];
    unsigned high_wait = (h->admitted ? h->entered : h->finished) - h->requested;
    lab_trace_seal(horizon);

    const char *name = LOCK_MODE == 0 ? "no lock" : LOCK_MODE == 1 ? "binary gate" : "mutex";
    printf("Mode: %s; Low delay: %u ticks\n", name, (unsigned)HOLD_TICKS);
    for (unsigned i = 0; i < 4; ++i)
        printf("Observer tick %u: Low %s; base %u; effective %u\n",
               samples[i].tick, state_name(samples[i].state), samples[i].base, samples[i].effective);
    print_interval("Low", &workers[0]);
    print_interval("High", h);
    printf("Medium: start %u; end %u\n", medium_start, medium_end);
    printf("High observed wait: %u ticks\n", high_wait);
    if (!LOCK_MODE && workers[0].admitted && h->admitted) {
        unsigned overlap = workers[0].entered <= h->entered && h->entered < workers[0].leaving;
        printf("High entry inside Low interval: %s (no shared payload)\n", overlap ? "yes" : "no");
    }
    lab_event(100, high_wait, LOCK_MODE, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t high_handle, medium_handle, observer_handle;
    configASSERT(LOCK_MODE >= 0 && LOCK_MODE <= 2);
    configASSERT(HOLD_TICKS >= 2 && HOLD_TICKS <= 4);
    configASSERT(MEDIUM_END_TICK >= 5 && MEDIUM_END_TICK <= 7);
    configASSERT(CAPTURE_TICKS == 10);
    if (LOCK_MODE == 1) {
        lock = xSemaphoreCreateBinary();
        configASSERT(lock != NULL);
        BaseType_t ok = xSemaphoreGive(lock); /* Initial available token. */
        configASSERT(ok == pdPASS);
    } else if (LOCK_MODE == 2) {
        lock = xSemaphoreCreateMutex();
        configASSERT(lock != NULL);
    }
    configASSERT(xTaskCreate(low, "Low", 256, NULL, 1, &low_handle) == pdPASS);
    configASSERT(xTaskCreate(high, "High", 256, NULL, 3, &high_handle) == pdPASS);
    configASSERT(xTaskCreate(medium, "Medium", 256, NULL, 2, &medium_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 320, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)low_handle, 1, 0);
    lab_event(40, (unsigned)high_handle, 2, 0);
    lab_event(40, (unsigned)medium_handle, 3, 0);
    lab_event(40, (unsigned)observer_handle, 4, 0);
    lab_event(120, 0, LOCK_MODE, HOLD_TICKS);
    lab_event(121, 0, MEDIUM_END_TICK, CAPTURE_TICKS);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
