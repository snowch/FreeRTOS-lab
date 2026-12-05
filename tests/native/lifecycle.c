/* Independent host-port lifecycle check: compare API states and partial order,
 * not exact wall-clock ticks or guest-emulated timing. Never query a deleted
 * handle. Trace callbacks record addresses only, with no FreeRTOS API calls. */
#include "FreeRTOS.h"
#include "task.h"
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

static TaskHandle_t worker;
static uintptr_t worker_address, idle_address, controller_address;
static atomic_uint create_count, idle_switches, deletion_seen, post_delete_switches;
static uintptr_t created[4];
static atomic_uint event_count;
static unsigned events[8];

static void checkpoint(unsigned event) {
    unsigned index=atomic_fetch_add(&event_count,1);
    configASSERT(index<sizeof events/sizeof events[0]);
    events[index]=event;
}

void lab_native_created(const void *task) {
    unsigned i=atomic_fetch_add(&create_count,1);
    configASSERT(i<sizeof created/sizeof created[0]);
    created[i]=(uintptr_t)task;
}

void lab_native_deleted(const void *task) {
    configASSERT((uintptr_t)task==worker_address && !atomic_load(&deletion_seen));
    checkpoint(8);
    atomic_store(&deletion_seen,1);
}

void lab_native_switched(const void *task) {
    uintptr_t address=(uintptr_t)task;
    if(idle_address && address==idle_address)atomic_fetch_add(&idle_switches,1);
    if(atomic_load(&deletion_seen) && address==worker_address)atomic_fetch_add(&post_delete_switches,1);
}

static void lower_worker(void *unused) {
    (void)unused;
    configASSERT((uintptr_t)xTaskGetCurrentTaskHandle()==worker_address);
    checkpoint(2);
    vTaskDelay(20);
    checkpoint(7);
    vTaskDelete(NULL);
    configASSERT(0); /* A self-deleted task must not continue. */
}

static void controller(void *unused) {
    (void)unused;
    TaskHandle_t self=xTaskGetCurrentTaskHandle();
    controller_address=(uintptr_t)self;
    idle_address=(uintptr_t)xTaskGetIdleTaskHandle();
    configASSERT(self && idle_address && worker_address);
    configASSERT(controller_address!=worker_address && controller_address!=idle_address && worker_address!=idle_address);
    configASSERT(eTaskGetState(self)==eRunning);
    configASSERT(eTaskGetState(worker)==eReady);
    checkpoint(1);

    /* Let lower priority execute then block. Check named state, not an exact
     * host timestamp; allow a small scheduling window on the POSIX host. */
    for(unsigned attempt=0;attempt<10 && eTaskGetState(worker)!=eBlocked;attempt++)
        vTaskDelay(1);
    configASSERT(eTaskGetState(worker)==eBlocked && atomic_load(&event_count)==2);
    checkpoint(3);
    vTaskSuspend(worker);
    configASSERT(eTaskGetState(worker)==eSuspended);
    checkpoint(4);

    /* Wait longer than the original planned delay, without comparing
     * wall time to emulated ticks. Suspended task must not resume itself. */
    TickType_t before=xTaskGetTickCount();
    vTaskDelay(25);
    configASSERT(xTaskGetTickCount()-before>=25);
    configASSERT(eTaskGetState(worker)==eSuspended && atomic_load(&event_count)==4);
    configASSERT(atomic_load(&idle_switches)>0);
    checkpoint(5);

    vTaskResume(worker);
    /* Controller is still higher priority, so lower worker is ready, not running. */
    configASSERT(eTaskGetState(worker)==eReady);
    checkpoint(6);
    /* No more dereferencing/querying worker: its self-delete may free it. */
    for(unsigned attempt=0;attempt<10 && !atomic_load(&deletion_seen);attempt++)
        vTaskDelay(1);
    configASSERT(atomic_load(&deletion_seen)==1);
    vTaskDelay(3); /* Give scheduler further opportunity; no later worker dispatch. */
    configASSERT(atomic_load(&post_delete_switches)==0);
    configASSERT(atomic_load(&event_count)==8 && atomic_load(&create_count)==3);
    configASSERT(created[0]==worker_address && created[1]==controller_address && created[2]==idle_address);
    for(unsigned i=0;i<8;i++)configASSERT(events[i]==i+1);
    puts("PASS: lifecycle running/ready/blocked/suspended/ready; idle dispatch; create/delete; order=1,2,3,4,5,6,7,8");
    fflush(stdout);
    exit(EXIT_SUCCESS);
}

int main(void) {
    configASSERT(xTaskCreate(lower_worker,"worker",4096,NULL,2,&worker)==pdPASS);
    worker_address=(uintptr_t)worker;
    configASSERT(xTaskCreate(controller,"observer",4096,NULL,3,NULL)==pdPASS);
    vTaskStartScheduler();
    return EXIT_FAILURE;
}
