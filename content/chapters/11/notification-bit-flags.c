#include <stdio.h>
#include <stdint.h>
#include "FreeRTOS.h"
#include "task.h"

#define SAMPLE_BIT 1
#define STATUS_BIT 2
#define CLEAR_MASK 3
#define SAMPLE_REPEAT 2
#define CAPTURE_TICKS 8

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned call, returned, success, mask;
} Operation;

typedef struct {
    unsigned tick;
    eTaskState state;
} Sample;

static TaskHandle_t receiver_handle, sender_handle;
static TickType_t origin;
static Operation waits[3], sets[4];
static Sample samples[2];
static volatile unsigned receiver_done, sender_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

static void receiver(void *parameter)
{
    (void)parameter;
    wait_until(3);
    for (unsigned i = 0; i < 3; ++i) {
        unsigned id = 101 + i;
        Operation *op = &waits[i];
        uint32_t value;
        lab_event(113, id, CLEAR_MASK, 0); /* No bits cleared on entry. */
        op->call = xTaskGetTickCount();
        lab_event(111, id, op->call, 402); /* Wait bits, two ticks. */
        BaseType_t result = xTaskNotifyWait(0, CLEAR_MASK, &value, 2);
        op->returned = xTaskGetTickCount();
        op->success = result == pdTRUE;
        lab_event(112, id, op->returned, op->success);
        /* A timeout is NOT a newly received notification; ignore its output. */
        if (result == pdTRUE) {
            op->mask = value;
            lab_event(114, id, op->returned, op->mask);
        }
    }
    receiver_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void set_bits(unsigned index, uint32_t bits)
{
    Operation *op = &sets[index];
    unsigned id = 201 + index;
    op->mask = bits;
    lab_event(113, id, bits, 0);
    op->call = xTaskGetTickCount();
    lab_event(111, id, op->call, 200); /* Set bits, no wait. */
    BaseType_t result = xTaskNotify(receiver_handle, bits, eSetBits);
    op->returned = xTaskGetTickCount();
    op->success = result == pdPASS;
    lab_event(112, id, op->returned, op->success);
    configASSERT(result == pdPASS);
}

static void sender(void *parameter)
{
    (void)parameter;
    wait_until(1);
    for (unsigned i = 0; i < SAMPLE_REPEAT; ++i) set_bits(i, SAMPLE_BIT);
    set_bits(SAMPLE_REPEAT, STATUS_BIT);
    wait_until(6);
    set_bits(SAMPLE_REPEAT + 1, SAMPLE_BIT);
    sender_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void observe(Sample *s)
{
    s->state = eTaskGetState(receiver_handle);
    s->tick = xTaskGetTickCount();
    lab_event(61, (unsigned)receiver_handle, s->tick, (unsigned)s->state);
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
    observe(&samples[0]);
    wait_until(4);
    observe(&samples[1]);
    wait_until(CAPTURE_TICKS);
    configASSERT(receiver_done && sender_done);
    unsigned successes = 0;
    for (unsigned i = 0; i < 3; ++i) successes += waits[i].success;
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);

    printf("Clear-on-exit mask: %u; early SAMPLE sets: %u\n",
           (unsigned)CLEAR_MASK, (unsigned)SAMPLE_REPEAT);
    for (unsigned i = 0; i < 2; ++i)
        printf("Observer tick %u: Receiver %s\n", samples[i].tick, state_name(samples[i].state));
    for (unsigned i = 0; i < SAMPLE_REPEAT + 2; ++i)
        printf("Set %u: call %u, return %u; offered mask %u; %s\n", i + 1,
               sets[i].call, sets[i].returned, sets[i].mask, sets[i].success ? "success" : "failure");
    for (unsigned i = 0; i < 3; ++i) {
        Operation *op = &waits[i];
        printf("Wait %u: call %u, return %u; ", i + 1, op->call, op->returned);
        if (op->success)
            printf("received mask %u; SAMPLE %u, STATUS %u\n", op->mask,
                   (unsigned)((op->mask & SAMPLE_BIT) != 0),
                   (unsigned)((op->mask & STATUS_BIT) != 0));
        else
            puts("no new notification (timeout)");
    }
    printf("Successful waits: %u / 3; set calls: %u\n", successes, (unsigned)SAMPLE_REPEAT + 2);
    printf("Capture ended at tick %u\n", horizon);
    lab_event(100, SAMPLE_REPEAT + 5, successes, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t reporter_handle;
    configASSERT(SAMPLE_BIT == 1 && STATUS_BIT == 2);
    configASSERT(CLEAR_MASK >= 0 && CLEAR_MASK <= 3);
    configASSERT(SAMPLE_REPEAT >= 1 && SAMPLE_REPEAT <= 2);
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
