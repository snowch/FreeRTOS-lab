#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

/* 0: tight retry; 1: delay; 2: bounded blocking take */
#define RETRY_MODE 0
#define RETRY_GAP 1
#define RETRY_WINDOW 6
#define ATTEMPT_LIMIT 20000
#define CAPTURE_TICKS 9

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

static SemaphoreHandle_t signal;
static TaskHandle_t low_handle;
static TickType_t origin;
static unsigned attempts, first_call, last_call, last_return, high_success, reached_window, high_exit;
static unsigned low_start, give_call, give_return, give_success;
static volatile unsigned high_done, low_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void high(void *parameter)
{
    (void)parameter;
    /* Only High writes these aggregate diagnostics; no per-spin printing
       or unbounded trace records. Kernel interrupts remain enabled. */
    while (attempts < ATTEMPT_LIMIT && xTaskGetTickCount() < origin + RETRY_WINDOW) {
        last_call = xTaskGetTickCount();
        if (attempts == 0) first_call = last_call;
        ++attempts;
        TickType_t wait = RETRY_MODE == 2 ? RETRY_WINDOW : 0;
        BaseType_t status = xSemaphoreTake(signal, wait);
        last_return = xTaskGetTickCount();
        if (status == pdPASS) { high_success = 1; break; }
        if (RETRY_MODE == 2) break;
        if (RETRY_MODE == 1) vTaskDelay(RETRY_GAP);
    }
    high_exit = xTaskGetTickCount();
    /* A guard exhaustion is not a successful complete retry window. */
    reached_window = !high_success && attempts < ATTEMPT_LIMIT && high_exit >= origin + RETRY_WINDOW;
    lab_event(171, 1, first_call, last_call);
    lab_event(172, 1, last_return, attempts);
    lab_event(173, 1, high_success, reached_window);
    lab_event(177, 1, high_exit, ATTEMPT_LIMIT);
    high_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void low(void *parameter)
{
    (void)parameter;
    low_start = xTaskGetTickCount();
    lab_event(174, 2, low_start, 1);
    wait_until(2);
    give_call = xTaskGetTickCount();
    lab_event(174, 2, give_call, 2);
    BaseType_t status = xSemaphoreGive(signal);
    give_return = xTaskGetTickCount();
    give_success = status == pdPASS;
    lab_event(175, 2, give_return, give_success);
    configASSERT(give_success);
    low_done = 1;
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
    unsigned initial = uxSemaphoreGetCount(signal);
    lab_event(176, 0, xTaskGetTickCount(), initial);
    configASSERT(initial == 0);
    unsigned sampled[2];
    eTaskState states[2];
    for (unsigned i = 0; i < 2; ++i) {
        wait_until(1 + 2 * i);
        states[i] = eTaskGetState(low_handle);
        sampled[i] = xTaskGetTickCount();
        lab_event(61, (unsigned)low_handle, sampled[i], (unsigned)states[i]);
    }
    wait_until(CAPTURE_TICKS);
    configASSERT(high_done && low_done);
    unsigned final = uxSemaphoreGetCount(signal);
    unsigned horizon = xTaskGetTickCount();
    lab_event(176, 0, horizon, final);
    lab_trace_seal(horizon);

    const char *mode = RETRY_MODE == 0 ? "tight retry" : RETRY_MODE == 1 ? "delay between retries" : "bounded blocking take";
    printf("Mode: %s; retry window %u ticks; gap %u\n", mode, RETRY_WINDOW, RETRY_GAP);
    printf("Initial signal count: %u\n", initial);
    for (unsigned i = 0; i < 2; ++i) printf("Observer tick %u: Low %s\n", sampled[i], state_name(states[i]));
    printf("High: attempts %u; first call %u; last call %u; last return %u; exit %u\n", attempts, first_call, last_call, last_return, high_exit);
    unsigned guard_exhausted = !high_success && attempts == ATTEMPT_LIMIT;
    printf("High consumed signal: %u; complete retry window: %u; guard exhausted: %u\n", high_success, reached_window, guard_exhausted);
    printf("Low: start %u; Give call %u; return %u; %s\n", low_start, give_call, give_return, give_success ? "success" : "failure");
    printf("Final signal count: %u\n", final);
    printf("Capture ended at tick %u\n", horizon);
    /* A faster target may reach the attempt ceiling first. The capture
       is incomplete for the retry-window question, but USB must remain
       live and the actual bounded outcome must be reported. */
    configASSERT(attempts > 0 && attempts <= ATTEMPT_LIMIT &&
                 (high_success || reached_window || guard_exhausted));
    configASSERT(final + high_success == give_success);
    lab_event(100, attempts, high_success, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t high_handle, reporter;
    configASSERT(RETRY_MODE >= 0 && RETRY_MODE <= 2);
    configASSERT(RETRY_GAP >= 1 && RETRY_GAP <= 2);
    configASSERT(RETRY_WINDOW == 6 && CAPTURE_TICKS == 9 && ATTEMPT_LIMIT == 20000);
    signal = xSemaphoreCreateBinary();
    configASSERT(signal != NULL);
    configASSERT(xTaskCreate(high, "High", 256, NULL, 3, &high_handle) == pdPASS);
    configASSERT(xTaskCreate(low, "Low", 256, NULL, 1, &low_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 320, NULL, 4, &reporter) == pdPASS);
    lab_event(40, (unsigned)high_handle, 1, 0);
    lab_event(40, (unsigned)low_handle, 2, 0);
    lab_event(40, (unsigned)reporter, 3, 0);
    lab_event(170, RETRY_MODE, RETRY_GAP, RETRY_WINDOW);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
