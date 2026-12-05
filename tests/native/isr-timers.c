/* Independent native POSIX reference: host atomics only, no host/emulator
 * numerical tick equivalence. Tick hook is actual kernel timer callback. */
#include <stdio.h>
#include <stdlib.h>
#include <stdatomic.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#if configUSE_TIMERS
#include "timers.h"
#endif
#ifndef CASE
#define CASE 0
#endif
#ifndef EDIT
#define EDIT 0
#endif
_Static_assert(ATOMIC_INT_LOCK_FREE==2,"host reference needs lock-free atomics");
typedef struct {unsigned id,value;} Item;
static TaskHandle_t worker_handle;
static QueueHandle_t q;
static _Atomic unsigned armed,fired,woken,accepted[3],received[3],values[3],background_done,worker_saw_bg,worker_done;
static _Atomic unsigned origin;
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
void vApplicationTickHook(void){
    if(!armed||fired)return;
    TickType_t tick=xTaskGetTickCountFromISR();
    if(tick-origin<6)return;
    BaseType_t wake=pdFALSE;
    if(CASE==0)vTaskNotifyGiveFromISR(worker_handle,&wake);
    else if(CASE==1)
        for(unsigned i=0;i<3;i++){
            Item item={i+1,10*(i+1)};
            accepted[i]=xQueueSendFromISR(q,&item,&wake)==pdPASS;
        }
    woken=wake;fired=1;
}
static void worker(void *p){
    (void)p;
    if(CASE==1){
        for(unsigned i=0;i<3;i++){
            Item item;
            received[i]=xQueueReceive(q,&item,i?3:25)==pdPASS;
            if(received[i]){configASSERT(item.id==i+1);values[i]=item.value;}
        }
    }else received[0]=ulTaskNotifyTake(pdTRUE,35);
    worker_saw_bg=background_done;worker_done=1;park();
}
static void background(void *p){
    (void)p;vTaskDelay(3);TickType_t start=xTaskGetTickCount();
    while(xTaskGetTickCount()-start<20){}
    background_done=1;park();
}
#if configUSE_TIMERS
static TimerHandle_t timers[5];
static unsigned ids[5]={0,1,2,3,4};
static TaskHandle_t daemon;
static _Atomic unsigned callbacks[5],command_accepted[5],callback_saw_bg,producer_done;
static void callback(TimerHandle_t t){
    unsigned i=0;while(i<5&&pvTimerGetTimerID(t)!=&ids[i])i++;
    configASSERT(i<5&&timers[i]==t&&xTaskGetCurrentTaskHandle()==daemon);
    callbacks[i]++;
    if(CASE==3){callback_saw_bg=background_done;configASSERT(xTaskNotifyGive(worker_handle)==pdPASS);}
}
static void producer(void *p){
    (void)p;vTaskDelay(5);
    /* Independent producer acceptance ledger has five distinct slots. */
    for(unsigned i=0;i<5;i++)command_accepted[i]=xTimerStart(timers[i],EDIT?2:0)==pdPASS;
    producer_done=1;park();
}
#endif
static void reporter(void *p){
    (void)p;
    if(CASE<=1){taskENTER_CRITICAL();origin=xTaskGetTickCount();armed=1;taskEXIT_CRITICAL();}
#if configUSE_TIMERS
    if(CASE>=2){
        daemon=xTimerGetTimerDaemonTaskHandle();configASSERT(daemon);
        if(CASE==2){
            configASSERT(xTimerStart(timers[0],0)==pdPASS);
            configASSERT(xTimerStart(timers[1],0)==pdPASS);
            vTaskDelay(35);
            configASSERT(xTimerStop(timers[0],0)==pdPASS);
            configASSERT(xTimerStop(timers[1],0)==pdPASS);
            /* Successful stop enqueue does not assert immediate inactivity. */
            vTaskDelay(5);
            configASSERT(xTimerIsTimerActive(timers[0])==pdFALSE&&xTimerIsTimerActive(timers[1])==pdFALSE);
            configASSERT(callbacks[0]==1&&(EDIT?callbacks[1]>1:callbacks[1]==1));
            printf("PASS: native timer repeat=%u one-shot once, callback daemon identity, repeat count predicate and processed inactivity\n",EDIT);
        }else if(CASE==3){
            configASSERT(xTimerStart(timers[0],0)==pdPASS);
            vTaskDelay(45);configASSERT(callbacks[0]==1&&worker_done&&background_done);
            configASSERT(callback_saw_bg==(configTIMER_TASK_PRIORITY==1)&&worker_saw_bg==1&&received[0]==1);
            configASSERT(xTimerIsTimerActive(timers[0])==pdFALSE);
            printf("PASS: native timer load daemon=%u callback after background=%u worker after background=1\n",(unsigned)configTIMER_TASK_PRIORITY,callback_saw_bg);
        }else {
            vTaskDelay(45);configASSERT(producer_done);
            unsigned total=0;
            for(unsigned i=0;i<5;i++){
                configASSERT(command_accepted[i]==(EDIT||i<3)&&callbacks[i]==command_accepted[i]&&xTimerIsTimerActive(timers[i])==pdFALSE);
                total+=command_accepted[i];
            }
            printf("PASS: native timer commands wait=%u accepted=%u actual unique callbacks and inactive\n",EDIT?2:0,total);
        }
    } else
#endif
    {
        vTaskDelay(45);configASSERT(fired&&background_done&&worker_done);
        if(CASE==0){
            configASSERT(received[0]==1&&woken==(EDIT?0:1)&&worker_saw_bg==(EDIT?1:0));
            printf("PASS: native tick notify worker=%u woken=%u background-before-worker=%u\n",EDIT?1:3,woken,worker_saw_bg);
        }else {
            unsigned count=EDIT?3:2;
            configASSERT(woken==1&&uxQueueMessagesWaiting(q)==0);
            for(unsigned i=0;i<3;i++)configASSERT(accepted[i]==(i<count)&&received[i]==accepted[i]&&values[i]==(i<count?10*(i+1):0));
            printf("PASS: native tick queue capacity=%u accepted/received=%u FIFO/full and aggregate wake=1\n",count,count);
        }
    }
    fflush(stdout);exit(0);
}
int main(void){
    if(CASE<=1){
        if(CASE==1){q=xQueueCreate(EDIT?3:2,sizeof(Item));configASSERT(q);}
        configASSERT(xTaskCreate(worker,"worker",2048,0,(CASE==0&&EDIT)?1:3,&worker_handle)==pdPASS);
        configASSERT(xTaskCreate(background,"background",2048,0,2,0)==pdPASS);
    }
#if configUSE_TIMERS
    else {
        unsigned count=CASE==2?2:CASE==3?1:5;
        for(unsigned i=0;i<count;i++){
            timers[i]=xTimerCreate("timer",CASE==2&&i==1?7:10,CASE==2&&i==1&&EDIT?pdTRUE:pdFALSE,&ids[i],callback);
            configASSERT(timers[i]);
        }
        if(CASE==3){
            configASSERT(xTaskCreate(worker,"worker",2048,0,1,&worker_handle)==pdPASS);
            configASSERT(xTaskCreate(background,"background",2048,0,2,0)==pdPASS);
        }else if(CASE==4)configASSERT(xTaskCreate(producer,"producer",2048,0,3,0)==pdPASS);
    }
#endif
    configASSERT(xTaskCreate(reporter,"report",2048,0,4,0)==pdPASS);
    vTaskStartScheduler();return 1;
}
