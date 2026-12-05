#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"

#define BURST_COUNT 3
#define CLEAR_COUNT_ON_EXIT 1
#define CAPTURE_TICKS 8

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned call, returned, value;
} Operation;

static TaskHandle_t receiver_handle, sender_handle;
static TickType_t origin;
static Operation takes[4], gives[4];
static volatile unsigned receiver_done, sender_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void receiver(void *parameter)
{
    (void)parameter;
    wait_until(3); /* Ordinary task delay: not waiting on its notification. */
    for (unsigned i = 0; i < 4; ++i) {
        Operation *op = &takes[i];
        unsigned id = 101 + i;
        lab_event(113, id, 0, CLEAR_COUNT_ON_EXIT);
        op->call = xTaskGetTickCount();
        lab_event(111, id, op->call, 301); /* Take, wait budget 1. */
        op->value = ulTaskNotifyTake(CLEAR_COUNT_ON_EXIT, 1);
        op->returned = xTaskGetTickCount();
        lab_event(112, id, op->returned, op->value);
    }
    receiver_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void sender(void *parameter)
{
    (void)parameter;
    wait_until(1);
    for (unsigned i = 0; i < BURST_COUNT; ++i) {
        Operation *op = &gives[i];
        unsigned id = 201 + i;
        op->call = xTaskGetTickCount();
        lab_event(111, id, op->call, 100); /* Give count, no wait. */
        BaseType_t result = xTaskNotifyGive(receiver_handle);
        op->returned = xTaskGetTickCount();
        op->value = result == pdPASS;
        lab_event(112, id, op->returned, op->value);
        configASSERT(result == pdPASS);
    }
    sender_done = 1;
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

static void reporter(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    wait_until(2);
    eTaskState state = eTaskGetState(receiver_handle);
    unsigned sampled = xTaskGetTickCount();
    lab_event(61, (unsigned)receiver_handle, sampled, (unsigned)state);
    wait_until(CAPTURE_TICKS);
    configASSERT(receiver_done && sender_done);
    unsigned successes = 0;
    for (unsigned i = 0; i < 4; ++i) successes += takes[i].value != 0;
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Burst: %u gives; clear count on exit: %u\n",
           (unsigned)BURST_COUNT, (unsigned)CLEAR_COUNT_ON_EXIT);
    printf("Observer tick %u: Receiver %s\n", sampled, state_name(state));
    for (unsigned i = 0; i < BURST_COUNT; ++i)
        printf("Give %u: call %u, return %u; %s\n", i + 1,
               gives[i].call, gives[i].returned, gives[i].value ? "success" : "failure");
    for (unsigned i = 0; i < 4; ++i)
        printf("Take %u: call %u, return %u; returned count %u\n", i + 1,
               takes[i].call, takes[i].returned, takes[i].value);
    printf("Successful takes: %u / 4; zero returns: %u\n", successes, 4 - successes);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, BURST_COUNT + 4, successes, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t reporter_handle;
    configASSERT(BURST_COUNT >= 1 && BURST_COUNT <= 4);
    configASSERT(CLEAR_COUNT_ON_EXIT == 0 || CLEAR_COUNT_ON_EXIT == 1);
    configASSERT(CAPTURE_TICKS == 8);
    configASSERT(xTaskCreate(receiver, "Receiver", 256, NULL, 3, &receiver_handle) == pdPASS);
    configASSERT(xTaskCreate(sender, "Sender", 256, NULL, 2, &sender_handle) == pdPASS);
    configASSERT(xTaskCreate(reporter, "Reporter", 256, NULL, 4, &reporter_handle) == pdPASS);
    lab_event(40, (unsigned)receiver_handle, 1, 0);
    lab_event(40, (unsigned)sender_handle, 2, 0);
    lab_event(40, (unsigned)reporter_handle, 3, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
