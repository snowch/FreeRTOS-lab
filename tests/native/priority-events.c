/* Independent POSIX FreeRTOS checks, not numerical emulator timing tests. */
#include <stdio.h>
#include <stdatomic.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"
#include "event_groups.h"

#ifndef CASE
#define CASE 0 /* inversion, notification count, notification bits, event flags */
#endif
#ifndef EDIT
#define EDIT 0
#endif
static TaskHandle_t low_handle, receiver;
static SemaphoreHandle_t lock;
static EventGroupHandle_t group;
/* Native POSIX tasks are host threads. Use lock-free host-only atomics
 * for observation bookkeeping, not a browser or board C capability claim. */
_Static_assert(ATOMIC_INT_LOCK_FREE == 2, "Native fixture requires lock-free unsigned atomics");
static _Atomic unsigned done[3], middle_finished;
static _Atomic unsigned inherited, base, released_priority, interference, values[4], ok[4], current;
static void park(void) { for (;;) vTaskDelay(portMAX_DELAY); }

static void low(void *p) {
    (void)p;
    configASSERT(xSemaphoreTake(lock,30)==pdPASS);
    vTaskDelay(12);
    interference=middle_finished;
    configASSERT(xSemaphoreGive(lock)==pdPASS);
    released_priority=uxTaskPriorityGet(NULL);
    done[0]=1;park();
}
static void high(void *p) {
    (void)p;vTaskDelay(3);
    configASSERT(xSemaphoreTake(lock,30)==pdPASS);
    configASSERT(xSemaphoreGive(lock)==pdPASS);
    done[1]=1;park();
}
static void middle(void *p) {
    (void)p;vTaskDelay(5);
    TickType_t start=xTaskGetTickCount();
    while(xTaskGetTickCount()-start<15){}
    middle_finished=1;done[2]=1;park();
}
static void notify_receiver(void *p) {
    (void)p;vTaskDelay(10);
    if(CASE==1){
        for(unsigned i=0;i<4;i++)values[i]=ulTaskNotifyTake(EDIT?pdFALSE:pdTRUE,3);
    }else {
        for(unsigned i=0;i<3;i++){
            uint32_t v=0;
            ok[i]=xTaskNotifyWait(0,EDIT?1:3,&v,i==2?20:3)==pdTRUE;
            if(ok[i])values[i]=v;
        }
    }
    done[0]=1;park();
}
static void notify_sender(void *p) {
    (void)p;vTaskDelay(3);
    if(CASE==1){for(unsigned i=0;i<3;i++)configASSERT(xTaskNotifyGive(receiver)==pdPASS);}
    else {
        configASSERT(xTaskNotify(receiver,1,eSetBits)==pdPASS);
        configASSERT(xTaskNotify(receiver,1,eSetBits)==pdPASS);
        configASSERT(xTaskNotify(receiver,2,eSetBits)==pdPASS);
        vTaskDelay(17);
        configASSERT(xTaskNotify(receiver,1,eSetBits)==pdPASS);
    }
    done[1]=1;park();
}
static void event_high(void *p){
    (void)p;
    values[0]=xEventGroupWaitBits(group,CASE==3?1:3,CASE==5?pdTRUE:(EDIT?pdFALSE:pdTRUE),
                                 (CASE==4||(CASE==5&&EDIT))?pdTRUE:pdFALSE,CASE==5?12:25);
    if(CASE==3){vTaskDelay(3);values[2]=xEventGroupWaitBits(group,1,EDIT?pdFALSE:pdTRUE,pdFALSE,5);}
    done[0]=1;park();
}
static void event_low(void *p){
    (void)p;values[1]=xEventGroupWaitBits(group,1,EDIT?pdFALSE:pdTRUE,pdFALSE,25);done[1]=1;park();
}
static void event_sender(void *p){
    (void)p;vTaskDelay(5);xEventGroupSetBits(group,1);
    if(CASE==4){vTaskDelay(5);xEventGroupSetBits(group,2);}
    done[2]=1;park();
}
static void report(void *p){
    (void)p;
    if(CASE==0){vTaskDelay(7);
        base=uxTaskBasePriorityGet(low_handle);inherited=uxTaskPriorityGet(low_handle);
        configASSERT(eTaskGetState(low_handle)==eBlocked);
    }
    vTaskDelay(45);
    configASSERT(done[0]&&done[1]&&(CASE!=0||done[2]));
    switch(CASE){
    case 0:
        configASSERT(base==1&&inherited==(EDIT?3:1)&&released_priority==1&&interference==(EDIT?0:1));
        printf("PASS: native inversion lock=%u base/effective=%u/%u restored=%u medium-before-release=%u\n",EDIT,base,inherited,released_priority,interference);break;
    case 1:
        configASSERT(values[0]==3&&values[1]==(EDIT?2:0)&&values[2]==(EDIT?1:0)&&values[3]==0);
        printf("PASS: native notification count edit=%u results=%u,%u,%u,%u\n",EDIT,values[0],values[1],values[2],values[3]);break;
    case 2:
        configASSERT(ok[0]&&!ok[1]&&ok[2]&&values[0]==3&&values[2]==(EDIT?3:1));
        printf("PASS: native notification bits edit=%u mask=%u timeout=%u mask=%u\n",EDIT,values[0],ok[1],values[2]);break;
    case 3:
        current=xEventGroupGetBits(group);
        configASSERT(done[2]&&values[0]==1&&values[1]==1&&values[2]==(EDIT?1:0)&&current==(EDIT?1:0));
        printf("PASS: native shared event bits edit=%u first=%u/%u second=%u final=%u\n",EDIT,values[0],values[1],values[2],current);break;
    case 4:
        current=xEventGroupGetBits(group);
        configASSERT(done[2]&&values[0]==3&&current==(EDIT?3:0));
        printf("PASS: native all event bits edit=%u returned=%u final=%u\n",EDIT,values[0],current);break;
    case 5:
        current=xEventGroupGetBits(group);
        /* OR succeeds on bit 1 and clears; the AND wait expires without bit 2,
         * yielding a partial snapshot and leaving bit 1 set. */
        configASSERT(done[2]&&values[0]==1&&current==(EDIT?1:0));
        printf("PASS: native event condition all=%u returned=%u final=%u\n",EDIT,values[0],current);break;
    }
    fflush(stdout);exit(0);
}
int main(void){
    if(CASE==0){
        lock=EDIT?xSemaphoreCreateMutex():xSemaphoreCreateBinary();configASSERT(lock);
        if(!EDIT)configASSERT(xSemaphoreGive(lock)==pdPASS);
        configASSERT(xTaskCreate(low,"low",2048,NULL,1,&low_handle)==pdPASS);
        configASSERT(xTaskCreate(middle,"middle",2048,NULL,2,NULL)==pdPASS);
        configASSERT(xTaskCreate(high,"high",2048,NULL,3,NULL)==pdPASS);
    }else if(CASE<=2){
        configASSERT(xTaskCreate(notify_receiver,"receive",2048,NULL,3,&receiver)==pdPASS);
        configASSERT(xTaskCreate(notify_sender,"send",2048,NULL,2,NULL)==pdPASS);
    }else {
        group=xEventGroupCreate();configASSERT(group&&xEventGroupGetBits(group)==0);
        configASSERT(xTaskCreate(event_high,"high",2048,NULL,3,NULL)==pdPASS);
        if(CASE==3)configASSERT(xTaskCreate(event_low,"low",2048,NULL,2,NULL)==pdPASS);
        else done[1]=1;
        configASSERT(xTaskCreate(event_sender,"set",2048,NULL,1,NULL)==pdPASS);
    }
    configASSERT(xTaskCreate(report,"report",2048,NULL,4,NULL)==pdPASS);
    vTaskStartScheduler();return 1;
}
