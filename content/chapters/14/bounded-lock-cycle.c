#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

/* 0: opposite order; 1: common order */
#define LOCK_ORDER 0
#define A_SECOND_WAIT 3
#define B_SECOND_WAIT 5
#define FIRST_WAIT 8
#define CAPTURE_TICKS 12

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned id, resource, action, wait, call, returned, success;
} Operation;
typedef struct {
    Operation operations[4];
    unsigned count, both;
    volatile unsigned done;
} WorkerReport;
typedef struct { unsigned tag, first, second, second_wait, start; } Plan;

static const Plan plans[2] = {{1, 1, 2, A_SECOND_WAIT, 0},
    {2, LOCK_ORDER ? 1 : 2, LOCK_ORDER ? 2 : 1, B_SECOND_WAIT, 1}};
static SemaphoreHandle_t resources[2];
static TaskHandle_t handles[2];
static TickType_t origin;
static WorkerReport reports[2];

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

/* The worker owns its log and only releases a mutex it successfully took. */
static BaseType_t operation(WorkerReport *report, unsigned tag, unsigned resource,
                            unsigned action, unsigned wait)
{
    configASSERT(report->count < 4 && resource >= 1 && resource <= 2);
    Operation *r = &report->operations[report->count++];
    r->id = tag * 100 + report->count;
    r->resource = resource;
    r->action = action;
    r->wait = wait;
    lab_event(161, r->id, resource, action * 100 + wait);
    r->call = xTaskGetTickCount();
    lab_event(162, r->id, r->call, 0);
    BaseType_t status;
    if (action == 1) status = xSemaphoreTake(resources[resource - 1], wait);
    else status = xSemaphoreGive(resources[resource - 1]);
    r->returned = xTaskGetTickCount();
    r->success = status == pdPASS;
    lab_event(163, r->id, r->returned, r->success);
    return status;
}

static void worker(void *parameter)
{
    const Plan *p = parameter;
    WorkerReport *report = &reports[p->tag - 1];
    wait_until(p->start);
    if (operation(report, p->tag, p->first, 1, FIRST_WAIT) == pdPASS) {
        /* Deliberate bounded delay while holding the first lock: diagnostic
           coordination only, not a recommended long critical region. */
        wait_until(2);
        if (operation(report, p->tag, p->second, 1, p->second_wait) == pdPASS) {
            report->both = 1; /* The logical job needs both resources. */
            BaseType_t ok = operation(report, p->tag, p->second, 2, 0);
            configASSERT(ok == pdPASS);
        }
        /* Also reached on second-take timeout: return the first resource. */
        BaseType_t ok = operation(report, p->tag, p->first, 2, 0);
        configASSERT(ok == pdPASS);
    }
    unsigned tick = xTaskGetTickCount();
    lab_event(165, p->tag, tick, report->both);
    report->done = 1;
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

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    unsigned initial[2], final[2];
    for (unsigned i = 0; i < 2; ++i) {
        initial[i] = uxSemaphoreGetCount(resources[i]);
        lab_event(164, i + 1, xTaskGetTickCount(), initial[i]);
        configASSERT(initial[i] == 1);
    }
    wait_until(3);
    eTaskState state_a = eTaskGetState(handles[0]);
    eTaskState state_b = eTaskGetState(handles[1]);
    unsigned sampled = xTaskGetTickCount();
    lab_event(61, (unsigned)handles[0], sampled, (unsigned)state_a);
    lab_event(61, (unsigned)handles[1], sampled, (unsigned)state_b);
    wait_until(CAPTURE_TICKS);
    configASSERT(reports[0].done && reports[1].done);
    unsigned releases = 0;
    for (unsigned i = 0; i < 2; ++i) {
        final[i] = uxSemaphoreGetCount(resources[i]);
        lab_event(164, i + 1, xTaskGetTickCount(), final[i]);
        configASSERT(final[i] == 1);
        for (unsigned j = 0; j < reports[i].count; ++j) {
            Operation *r = &reports[i].operations[j];
            if (r->action == 2 && r->success) ++releases;
        }
    }
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Lock order: %s\n", LOCK_ORDER ? "common R1 then R2" : "opposite");
    printf("Initial availability: R1 %u; R2 %u\n", initial[0], initial[1]);
    printf("Observer tick %u: A %s; B %s\n", sampled, state_name(state_a), state_name(state_b));
    for (unsigned i = 0; i < 2; ++i) {
        for (unsigned j = 0; j < reports[i].count; ++j) {
            Operation *r = &reports[i].operations[j];
            printf("%c %s R%u: call %u, return %u; wait %u; %s\n",
                i ? 'B' : 'A', r->action == 1 ? "Take" : "Give", r->resource,
                r->call, r->returned, r->wait, r->success ? "success" : "failure");
        }
        printf("%c job: %s\n", i ? 'B' : 'A', reports[i].both ? "completed with both" : "abandoned safely");
    }
    unsigned completed = reports[0].both + reports[1].both;
    printf("Completed jobs: %u / 2; successful releases: %u\n", completed, releases);
    printf("Final availability: R1 %u; R2 %u\n", final[0], final[1]);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, completed, releases, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t reporter;
    configASSERT(LOCK_ORDER >= 0 && LOCK_ORDER <= 1);
    configASSERT(A_SECOND_WAIT >= 2 && A_SECOND_WAIT <= 4);
    configASSERT(B_SECOND_WAIT >= 2 && B_SECOND_WAIT <= 5);
    configASSERT(FIRST_WAIT == 8 && CAPTURE_TICKS == 12);
    resources[0] = xSemaphoreCreateMutex();
    resources[1] = xSemaphoreCreateMutex();
    configASSERT(resources[0] != NULL && resources[1] != NULL);
    configASSERT(xTaskCreate(worker, "A", 320, (void *)&plans[0], 3, &handles[0]) == pdPASS);
    configASSERT(xTaskCreate(worker, "B", 320, (void *)&plans[1], 2, &handles[1]) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 360, NULL, 4, &reporter) == pdPASS);
    lab_event(40, (unsigned)handles[0], 1, 0);
    lab_event(40, (unsigned)handles[1], 2, 0);
    lab_event(40, (unsigned)reporter, 3, 0);
    lab_event(160, LOCK_ORDER, A_SECOND_WAIT, B_SECOND_WAIT);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
