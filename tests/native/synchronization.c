/* Independent actual FreeRTOS POSIX reference. This is not learner code:
 * use C11 lock-free atomics for communication between native pthread tasks
 * and the POSIX timer signal handler, avoiding a host-language data race.
 * These atomics are not a claim of TinyCC or target atomic-instruction support.
 * Validate order and API invariants; no numerical native/browser/board timing
 * equivalence is asserted. */
#include <stdio.h>
#include <stdlib.h>
#include <stdatomic.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

#ifndef PERMITS
#define PERMITS 2
#endif
#ifndef LOCK_MODE
#define LOCK_MODE 1
#endif
_Static_assert(ATOMIC_INT_LOCK_FREE == 2, "Native hook counter must be lock-free.");
_Static_assert(PERMITS >= 1 && PERMITS <= 2, "Bounded permit pool only.");
_Static_assert(LOCK_MODE == 1 || LOCK_MODE == 2, "Critical or scheduler lock only.");

static TaskHandle_t observer, waiter_handle, high_handle, low_handle;
static _Atomic(SemaphoreHandle_t) object;
static _Atomic unsigned phase, started, finished, kind, wait_ticks, succeeded;
static _Atomic unsigned wait_elapsed;
static _Atomic unsigned protected_count, checksum;
static _Atomic unsigned hook_calls, high_ran, region_finished, low_done, high_done, inside_delta;

static void park(void) { for (;;) vTaskDelay(portMAX_DELAY); }
static void notify_observer(void) { xTaskNotifyGive(observer); }

/* Native-only qualified signal/timer fixture; no printf, allocation or ordinary
 * kernel API in the hook. Lock-free atomic counter access is intentional on
 * the host, unlike the qualified single-writer RV32 snapshot in learner C. */
void vApplicationTickHook(void)
{
    if (atomic_load_explicit(&hook_calls,memory_order_relaxed)<10000U)
        atomic_fetch_add_explicit(&hook_calls,1U,memory_order_relaxed);
}

static void waiter(void *ignored)
{
    (void)ignored;
    for (;;) {
        configASSERT(ulTaskNotifyTake(pdTRUE,80)==1);
        SemaphoreHandle_t s=atomic_load(&object);
        unsigned this_phase=atomic_load(&phase), this_kind=atomic_load(&kind);
        atomic_store(&started,this_phase);
        TickType_t before=xTaskGetTickCount();
        BaseType_t ok=xSemaphoreTake(s,atomic_load(&wait_ticks));
        atomic_store(&wait_elapsed,(unsigned)(xTaskGetTickCount()-before));
        atomic_store(&succeeded,ok==pdTRUE);
        if (ok==pdTRUE && this_kind!=0) {
            if(this_kind==2) {
                unsigned n=atomic_load(&protected_count), check=atomic_load(&checksum);
                configASSERT(check==2*n);
                atomic_store(&protected_count,n+3);
                atomic_store(&checksum,2*(n+3));
            }
            // Release only a successfully obtained permit/mutex; for a mutex
            // this is the actual acquiring task, never the controller.
            configASSERT(xSemaphoreGive(s)==pdTRUE);
        }
        atomic_store(&finished,this_phase);
        notify_observer();
    }
}

static void start_wait(SemaphoreHandle_t s,unsigned next,unsigned next_kind,unsigned timeout)
{
    atomic_store(&object,s);atomic_store(&phase,next);atomic_store(&kind,next_kind);
    atomic_store(&wait_ticks,timeout);xTaskNotifyGive(waiter_handle);
    // Observe Blocked after actual call begins, not a fixed tick assumption.
    TickType_t before=xTaskGetTickCount();
    while(atomic_load(&started)!=next || eTaskGetState(waiter_handle)!=eBlocked) {
        configASSERT(atomic_load(&finished)!=next);
        configASSERT(xTaskGetTickCount()-before<timeout);
        vTaskDelay(1);
    }
    configASSERT(uxSemaphoreGetCount(s)==0);
}
static void finish_wait(unsigned expected_phase,unsigned expected_success)
{
    while(atomic_load(&finished)!=expected_phase) configASSERT(ulTaskNotifyTake(pdTRUE,100)>=1);
    (void)ulTaskNotifyTake(pdTRUE,0); // consume any notification already delivered
    configASSERT(atomic_load(&succeeded)==expected_success);
    if(!expected_success) configASSERT(atomic_load(&wait_elapsed)>=atomic_load(&wait_ticks));
}

static void high(void *ignored)
{
    (void)ignored;
    configASSERT(ulTaskNotifyTake(pdTRUE,100)==1);
    vTaskDelay(2);
    // The high task cannot execute while the low region's lock remains held.
    configASSERT(atomic_load(&region_finished)==1);
    atomic_store(&high_ran,1);
    atomic_store(&high_done,1);notify_observer();park();
}
static void low(void *ignored)
{
    (void)ignored;
    configASSERT(ulTaskNotifyTake(pdTRUE,100)==1);
    if(LOCK_MODE==1){taskENTER_CRITICAL();}
    else {vTaskSuspendAll();}
    unsigned first=atomic_load_explicit(&hook_calls,memory_order_relaxed);
    configASSERT(atomic_load(&high_ran)==0);
    // Fixed bounded local iteration work, no tick-wait or kernel API inside.
    volatile unsigned work=0;
    for(unsigned i=0;i<200000000U;++i) work=work+1U;
    unsigned last=atomic_load_explicit(&hook_calls,memory_order_relaxed);
    configASSERT(work==200000000U && atomic_load(&high_ran)==0);
    atomic_store(&inside_delta,last-first);
    atomic_store(&region_finished,1); // may reschedule before exit/resume returns
    if(LOCK_MODE==1){taskEXIT_CRITICAL();}
    else {(void)xTaskResumeAll();}
    atomic_store(&low_done,1);notify_observer();park();
}

static void controller(void *ignored)
{
    (void)ignored;

    SemaphoreHandle_t binary=xSemaphoreCreateBinary();
    configASSERT(binary!=NULL && uxSemaphoreGetCount(binary)==0);
    configASSERT(xSemaphoreTake(binary,0)==pdFALSE);
    configASSERT(xSemaphoreGive(binary)==pdTRUE && uxSemaphoreGetCount(binary)==1);
    configASSERT(xSemaphoreGive(binary)==pdFALSE && uxSemaphoreGetCount(binary)==1);
    configASSERT(xSemaphoreTake(binary,0)==pdTRUE && uxSemaphoreGetCount(binary)==0);
    start_wait(binary,1,0,80);configASSERT(xSemaphoreGive(binary)==pdTRUE);
    finish_wait(1,1);configASSERT(uxSemaphoreGetCount(binary)==0);
    start_wait(binary,2,0,10);finish_wait(2,0);configASSERT(uxSemaphoreGetCount(binary)==0);
    vSemaphoreDelete(binary);

    SemaphoreHandle_t permits=xSemaphoreCreateCounting(PERMITS,PERMITS);
    configASSERT(permits!=NULL && uxSemaphoreGetCount(permits)==PERMITS);
    configASSERT(xSemaphoreGive(permits)==pdFALSE);
    for(unsigned i=0;i<PERMITS;++i)configASSERT(xSemaphoreTake(permits,0)==pdTRUE);
    configASSERT(xSemaphoreTake(permits,0)==pdFALSE && uxSemaphoreGetCount(permits)==0);
    start_wait(permits,3,1,10);finish_wait(3,0);configASSERT(uxSemaphoreGetCount(permits)==0);
    start_wait(permits,4,1,80);configASSERT(xSemaphoreGive(permits)==pdTRUE);
    finish_wait(4,1);configASSERT(uxSemaphoreGetCount(permits)==1);
    for(unsigned i=1;i<PERMITS;++i)configASSERT(xSemaphoreGive(permits)==pdTRUE);
    configASSERT(uxSemaphoreGetCount(permits)==PERMITS && xSemaphoreGive(permits)==pdFALSE);
    vSemaphoreDelete(permits);

    SemaphoreHandle_t mutex=xSemaphoreCreateMutex();
    configASSERT(mutex!=NULL && uxSemaphoreGetCount(mutex)==1);
    configASSERT(xSemaphoreTake(mutex,0)==pdTRUE);
    // Only read availability/state, not the protected record, from a waiter
    // that failed. Controller owns the mutex throughout this first attempt.
    start_wait(mutex,5,2,10);finish_wait(5,0);configASSERT(uxSemaphoreGetCount(mutex)==0);
    atomic_store(&protected_count,2);atomic_store(&checksum,4);
    start_wait(mutex,6,2,80);
    configASSERT(xSemaphoreGive(mutex)==pdTRUE); // acquiring controller releases
    finish_wait(6,1);
    configASSERT(uxSemaphoreGetCount(mutex)==1 && atomic_load(&protected_count)==5 && atomic_load(&checksum)==10);
    vSemaphoreDelete(mutex);

    // Native single-core port: distinguish scheduler suspension from critical
    // exclusion using real timer signal/hook evidence. No exact host tick count
    // or physical interval claim. The high p3 task waits while low p2 runs.
    xTaskNotifyGive(high_handle);xTaskNotifyGive(low_handle);
    while(!atomic_load(&high_done)||!atomic_load(&low_done)) configASSERT(ulTaskNotifyTake(pdTRUE,200)>=1);
    configASSERT(atomic_load(&region_finished)==1 && atomic_load(&high_ran)==1);
    unsigned delta=atomic_load(&inside_delta);
    configASSERT(LOCK_MODE==1?delta==0:delta>=2);
    printf("PASS: native binary signal/full/timeout, counting permits=%u restored, mutex same-owner/timeout/wake invariant, lock mode=%u exclusion and tick-hook distinction verified\n",(unsigned)PERMITS,(unsigned)LOCK_MODE);
    fflush(stdout);exit(0);
}
int main(void)
{
    configASSERT(xTaskCreate(waiter,"waiter",4096,NULL,3,&waiter_handle)==pdPASS);
    configASSERT(xTaskCreate(high,"high",4096,NULL,3,&high_handle)==pdPASS);
    configASSERT(xTaskCreate(low,"low",4096,NULL,2,&low_handle)==pdPASS);
    configASSERT(xTaskCreate(controller,"observer",4096,NULL,4,&observer)==pdPASS);
    vTaskStartScheduler();return EXIT_FAILURE;
}
