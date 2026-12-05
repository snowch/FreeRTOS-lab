#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

#define FIRST_RECEIVE_WAIT 4
#define HOLD_TICKS 4
#define SEND_WAIT_TICKS 5
#define LAST_RECEIVE_WAIT 2
#define CAPTURE_TICKS 10

extern void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
extern void lab_trace_seal(unsigned tick);

typedef struct {
    unsigned call, returned, result, value, count, sampled;
} Observation;

typedef struct {
    unsigned tick, count;
    eTaskState receiver, sender;
} Sample;

static QueueHandle_t queue;
static TaskHandle_t receiver_handle, sender_handle;
static TickType_t origin;
static Observation received[3], sent[3];
static Sample snapshots[2];
static volatile unsigned receiver_done, sender_done;

static void wait_until(unsigned offset)
{
    TickType_t now = xTaskGetTickCount();
    if (now < origin + offset) vTaskDelay(origin + offset - now);
}

/* Each caller supplies its own observation storage, even across blocking. */
static BaseType_t queue_call(Observation *r, unsigned id, unsigned send,
                             unsigned *value, TickType_t wait)
{
    r->call = xTaskGetTickCount();
    lab_event(82, id, r->call, (send ? 100 : 200) + wait);
    if (send) {
        r->value = *value;
        lab_event(84, id, 0, r->value);
    }
    BaseType_t result = send ? xQueueSend(queue, value, wait)
                             : xQueueReceive(queue, value, wait);
    r->returned = xTaskGetTickCount();
    r->result = result == pdPASS;
    lab_event(83, id, r->returned, r->result);
    if (!send && result == pdPASS) {
        r->value = *value;
        lab_event(84, id, 0, r->value);
    }
    r->count = uxQueueMessagesWaiting(queue);
    r->sampled = xTaskGetTickCount();
    lab_event(85, id, r->sampled, r->count);
    return result;
}

static void receiver(void *parameter)
{
    (void)parameter;
    unsigned item;
    configASSERT(queue_call(&received[0], 101, 0, &item, FIRST_RECEIVE_WAIT) == pdPASS);
    vTaskDelay(HOLD_TICKS); /* Holding up the next receive leaves the queue full. */
    configASSERT(queue_call(&received[1], 102, 0, &item, 0) == pdPASS);
    queue_call(&received[2], 103, 0, &item, LAST_RECEIVE_WAIT);
    receiver_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void sender(void *parameter)
{
    (void)parameter;
    wait_until(2);
    unsigned item = 10;
    configASSERT(queue_call(&sent[0], 201, 1, &item, 0) == pdPASS);
    item = 20;
    configASSERT(queue_call(&sent[1], 202, 1, &item, 0) == pdPASS);
    item = 30;
    queue_call(&sent[2], 203, 1, &item, SEND_WAIT_TICKS);
    sender_done = 1;
    for (;;) vTaskDelay(portMAX_DELAY);
}

static void observe(Sample *s)
{
    s->receiver = eTaskGetState(receiver_handle);
    s->sender = eTaskGetState(sender_handle);
    s->count = uxQueueMessagesWaiting(queue);
    s->tick = xTaskGetTickCount();
    lab_event(61, (unsigned)receiver_handle, s->tick, (unsigned)s->receiver);
    lab_event(61, (unsigned)sender_handle, s->tick, (unsigned)s->sender);
    lab_event(88, 0, s->tick, s->count);
}

static const char *state_name(eTaskState state)
{
    switch (state) {
        case eBlocked: return "Blocked";
        case eReady: return "Ready";
        case eRunning: return "Running";
        default: return "Other";
    }
}

static void print_call(const char *name, unsigned ordinal, const Observation *r, unsigned send)
{
    printf("%s %u: call %u, return %u; ", name, ordinal, r->call, r->returned);
    printf("elapsed %u; %s; ", r->returned - r->call,
           r->result ? "success" : "failure");
    if (send || r->result)
        printf("item %u; ", r->value);
    printf("sampled count %u\n", r->count);
}

static void observer(void *parameter)
{
    (void)parameter;
    origin = xTaskGetTickCount();
    lab_event(40, (unsigned)xTaskGetIdleTaskHandle(), 0, 0);
    lab_event(87, 0, origin, 1);
    lab_event(88, 0, origin, uxQueueMessagesWaiting(queue));
    wait_until(1);
    observe(&snapshots[0]);
    wait_until(3);
    observe(&snapshots[1]);
    wait_until(CAPTURE_TICKS);
    configASSERT(receiver_done && sender_done);

    unsigned remaining = uxQueueMessagesWaiting(queue);
    lab_event(88, 0, xTaskGetTickCount(), remaining);
    unsigned horizon = xTaskGetTickCount();
    lab_trace_seal(horizon);
    for (unsigned i = 0; i < 2; ++i) {
        const Sample *s = &snapshots[i];
        printf("Observer tick %u: receiver %s; sender %s; count %u\n",
               s->tick, state_name(s->receiver), state_name(s->sender), s->count);
    }
    unsigned successes = 0;
    for (unsigned i = 0; i < 3; ++i) {
        print_call("Receiver", i + 1, &received[i], 0);
        successes += received[i].result;
    }
    for (unsigned i = 0; i < 3; ++i) {
        print_call("Sender", i + 1, &sent[i], 1);
        successes += sent[i].result;
    }
    printf("Final queue count sample: %u\n", remaining);
    printf("Completed API calls: 6; successful calls: %u\n", successes);
    lab_event(100, 6, successes, horizon);
    for (;;) vTaskDelay(portMAX_DELAY);
}

int main(void)
{
    TaskHandle_t observer_handle;
    configASSERT(FIRST_RECEIVE_WAIT >= 3 && FIRST_RECEIVE_WAIT <= 4);
    configASSERT(HOLD_TICKS >= 3 && HOLD_TICKS <= 4);
    configASSERT(SEND_WAIT_TICKS >= 1 && SEND_WAIT_TICKS <= 5);
    configASSERT(LAST_RECEIVE_WAIT >= 1 && LAST_RECEIVE_WAIT <= 2);
    queue = xQueueCreate(1, sizeof(unsigned));
    configASSERT(queue != NULL);
    configASSERT(xTaskCreate(receiver, "Receiver", 256, NULL, 3, &receiver_handle) == pdPASS);
    configASSERT(xTaskCreate(sender, "Sender", 256, NULL, 2, &sender_handle) == pdPASS);
    configASSERT(xTaskCreate(observer, "Observer", 256, NULL, 4, &observer_handle) == pdPASS);
    lab_event(40, (unsigned)receiver_handle, 1, 0);
    lab_event(40, (unsigned)sender_handle, 2, 0);
    lab_event(40, (unsigned)observer_handle, 3, 0);
    vTaskStartScheduler();
    configASSERT(0);
    return 0;
}

void vApplicationTickHook(void) {}
