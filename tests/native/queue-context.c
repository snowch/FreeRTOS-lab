/* Independent actual POSIX FreeRTOS reference for queue and nested context
 * semantics. Delays use lower bounds, not browser/board tick equivalence.
 * The controller gates phases via notifications instead of presuming host
 * dispatch latency. All queue receives check status before reading payload. */
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>

#ifndef READING_VALUE
#define READING_VALUE 41
#endif
#ifndef POOL_SIZE
#define POOL_SIZE 2
#endif

struct Reading { unsigned sequence, value; };
static QueueHandle_t mailbox, free_list, ready_list;
static TaskHandle_t observer, receiver_task, sender_task;
static volatile unsigned receive_phase, send_phase, recv_started, recv_done, send_started, send_done;
static volatile TickType_t recv_wait, send_wait;
static volatile BaseType_t recv_status, send_status;
static volatile unsigned retained_result, accepted, delivered;
static struct Reading pool[POOL_SIZE];
static unsigned delivered_slot[4];

static void wait_control(void) { configASSERT(ulTaskNotifyTake(pdTRUE, 80) == 1); }
static void notify_observer(void) { xTaskNotifyGive(observer); }
static void park(void) { for (;;) vTaskDelay(portMAX_DELAY); }

/* Real nested helper returns through outer call after blocking on a queue.
 * No assumptions on a particular host register set or stack layout. */
static unsigned inner_wait(unsigned outer)
{
    volatile unsigned scratch = outer * 2;
    struct Reading item;
    recv_started = receive_phase;
    TickType_t before = xTaskGetTickCount();
    BaseType_t ok = xQueueReceive(mailbox, &item, receive_phase == 1 ? 40 : 5);
    recv_wait = xTaskGetTickCount() - before;
    recv_status = ok;
    configASSERT(scratch == outer * 2);
    if (ok == pdPASS) {
        configASSERT(item.sequence == 1 && item.value == READING_VALUE);
        return scratch + 1;
    }
    return 0;
}

static unsigned outer_wait(unsigned base)
{
    volatile unsigned outer = base + 5;
    unsigned returned = inner_wait(outer);
    configASSERT(outer == base + 5);
    return returned ? outer + returned : 0;
}

static void receive_worker(void *ignored)
{
    (void) ignored;
    for (;;) {
        wait_control();
        retained_result = outer_wait(READING_VALUE);
        recv_done = receive_phase;
        notify_observer();
    }
}

static void send_worker(void *ignored)
{
    (void) ignored;
    for (;;) {
        wait_control();
        struct Reading item = {send_phase, READING_VALUE};
        send_started = send_phase;
        TickType_t before = xTaskGetTickCount();
        BaseType_t ok = xQueueSend(mailbox, &item, send_phase == 3 ? 5 : 40);
        send_wait = xTaskGetTickCount() - before;
        send_status = ok;
        send_done = send_phase;
        notify_observer();
    }
}

/* Wait until the intended API call really blocks; do not assume a task
 * entering an API is already blocked at an arbitrary sampled instant. */
static void wait_blocked(TaskHandle_t handle, volatile unsigned *started, unsigned phase)
{
    TickType_t before = xTaskGetTickCount();
    for (;;) {
        if (*started == phase && eTaskGetState(handle) == eBlocked) return;
        configASSERT(xTaskGetTickCount() - before < 30);
        vTaskDelay(1);
    }
}

static unsigned slot_index(struct Reading *p)
{
    for (unsigned i=0; i<POOL_SIZE; ++i) if (p == &pool[i]) return i;
    configASSERT(0);
    return 0;
}

static void produce(void *ignored)
{
    (void) ignored;
    for (unsigned i=1; i<=4; ++i) {
        struct Reading *p;
        configASSERT(xQueueReceive(free_list, &p, 40) == pdPASS);
        configASSERT(slot_index(p)<POOL_SIZE);
        p->sequence=i;
        p->value=READING_VALUE+i;
        configASSERT(xQueueSend(ready_list, &p, 0) == pdPASS);
        accepted++;
        /* Ownership transferred, no further dereference. */
        vTaskDelay(1);
    }
    notify_observer();
    park();
}

static void consume(void *ignored)
{
    (void) ignored;
    for (unsigned i=1; i<=4; ++i) {
        struct Reading *p;
        configASSERT(xQueueReceive(ready_list, &p, 40) == pdPASS);
        delivered_slot[i-1] = slot_index(p);
        configASSERT(p->sequence==i && p->value==READING_VALUE+i);
        vTaskDelay(3);
        configASSERT(p->sequence==i && p->value==READING_VALUE+i);
        configASSERT(xQueueSend(free_list, &p, 0)==pdPASS);
        delivered++;
        /* Ownership returned, no pointer read or write. */
    }
    notify_observer();
    park();
}

static void control(void *ignored)
{
    (void) ignored;
    /* By-value queue copying: mutate source between actual API calls. */
    QueueHandle_t q=xQueueCreate(2,sizeof(struct Reading));
    configASSERT(q);
    struct Reading scratch={1,READING_VALUE};
    struct Reading copied;
    configASSERT(xQueueSend(q,&scratch,0)==pdPASS);
    scratch.value=999;
    configASSERT(xQueuePeek(q,&copied,0)==pdPASS);
    configASSERT(copied.sequence==1 && copied.value==READING_VALUE);
    configASSERT(uxQueueMessagesWaiting(q)==1 && uxQueueSpacesAvailable(q)==1);
    scratch.sequence=2;scratch.value=READING_VALUE+1;
    configASSERT(xQueueSend(q,&scratch,0)==pdPASS);
    scratch.sequence=3;scratch.value=READING_VALUE+2;
    configASSERT(xQueueSend(q,&scratch,0)==errQUEUE_FULL);
    configASSERT(uxQueueMessagesWaiting(q)==2 && uxQueueSpacesAvailable(q)==0);
    for (unsigned i=1;i<=2;++i) {
        configASSERT(xQueueReceive(q,&copied,0)==pdPASS);
        configASSERT(copied.sequence==i && copied.value==READING_VALUE+i-1);
    }
    configASSERT(xQueueReceive(q,&copied,0)==errQUEUE_EMPTY);
    configASSERT(xQueuePeek(q,&copied,0)==errQUEUE_EMPTY);
    configASSERT(uxQueueMessagesWaiting(q)==0);
    vQueueDelete(q);

    receive_phase=1;
    xTaskNotifyGive(receiver_task);
    wait_blocked(receiver_task,&recv_started,1);
    configASSERT(uxQueueMessagesWaiting(mailbox)==0 && recv_done==0);
    send_phase=1;
    xTaskNotifyGive(sender_task);
    /* Receive and send may notify at same tick; notifications count. */
    while (recv_done!=1 || send_done!=1) configASSERT(ulTaskNotifyTake(pdTRUE,80)>=1);
    (void) ulTaskNotifyTake(pdTRUE,0);
    configASSERT(recv_status==pdPASS && send_status==pdPASS);
    configASSERT(retained_result==3*(READING_VALUE+5)+1);
    configASSERT(uxQueueMessagesWaiting(mailbox)==0);

    /* A sender cannot complete when the occupied single slot is not freed. */
    struct Reading occupied={90,90};
    configASSERT(xQueueSend(mailbox,&occupied,0)==pdPASS);
    send_phase=2;
    xTaskNotifyGive(sender_task);
    wait_blocked(sender_task,&send_started,2);
    configASSERT(uxQueueMessagesWaiting(mailbox)==1 && send_done==1);
    configASSERT(xQueueReceive(mailbox,&copied,0)==pdPASS && copied.sequence==90);
    wait_control();
    configASSERT(send_done==2 && send_status==pdPASS);
    configASSERT(xQueueReceive(mailbox,&copied,0)==pdPASS && copied.sequence==2);
    configASSERT(xQueueSend(mailbox,&occupied,0)==pdPASS);
    send_phase=3;
    xTaskNotifyGive(sender_task);
    wait_control();
    configASSERT(send_done==3 && send_status==errQUEUE_FULL && send_wait>=5);
    configASSERT(xQueueReceive(mailbox,&copied,0)==pdPASS && copied.sequence==90);

    receive_phase=2;
    xTaskNotifyGive(receiver_task);
    wait_control();
    configASSERT(recv_done==2 && recv_status==errQUEUE_EMPTY && recv_wait>=5 && retained_result==0);

    /* Static pool: same pointer values transmitted through real queues;
     * value remains unchanged until ownership returns. */
    for (unsigned i=0;i<POOL_SIZE;++i) {
        struct Reading *p=&pool[i];
        configASSERT(xQueueSend(free_list,&p,0)==pdPASS);
    }
    configASSERT(xTaskCreate(produce,"producer",4096,NULL,3,NULL)==pdPASS);
    configASSERT(xTaskCreate(consume,"consumer",4096,NULL,2,NULL)==pdPASS);
    while (accepted<4 || delivered<4) configASSERT(ulTaskNotifyTake(pdTRUE,80)>=1);
    configASSERT(uxQueueMessagesWaiting(ready_list)==0 && uxQueueMessagesWaiting(free_list)==POOL_SIZE);
    for (unsigned i=0;i<4;++i) configASSERT(delivered_slot[i]==i%POOL_SIZE);
    unsigned free_mask=0;
    for (unsigned i=0;i<POOL_SIZE;++i) {
        struct Reading *p;
        configASSERT(xQueueReceive(free_list,&p,0)==pdPASS);
        unsigned bit=1u<<slot_index(p);
        configASSERT((free_mask&bit)==0);
        free_mask|=bit;
    }
    configASSERT(free_mask==(1u<<POOL_SIZE)-1);
    printf("PASS: native queue/context value=%u; FIFO copy, peek, capacity/drop, finite sender/receiver wake/timeout, nested locals, pool slots=%u ownership verified\n",
           (unsigned)READING_VALUE,(unsigned)POOL_SIZE);
    fflush(stdout);
    exit(0);
}

int main(void)
{
    mailbox=xQueueCreate(1,sizeof(struct Reading));
    free_list=xQueueCreate(POOL_SIZE,sizeof(struct Reading *));
    ready_list=xQueueCreate(POOL_SIZE,sizeof(struct Reading *));
    configASSERT(mailbox&&free_list&&ready_list);
    configASSERT(xTaskCreate(receive_worker,"rx",4096,NULL,3,&receiver_task)==pdPASS);
    configASSERT(xTaskCreate(send_worker,"tx",4096,NULL,2,&sender_task)==pdPASS);
    configASSERT(xTaskCreate(control,"observer",4096,NULL,4,&observer)==pdPASS);
    vTaskStartScheduler();
    return EXIT_FAILURE;
}
