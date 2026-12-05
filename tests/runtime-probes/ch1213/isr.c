/* Actual tick-hook input injection, not an external IRQ or hardware timer measurement. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#define QUEUE_MODE 0
#define WORKER_PRIORITY 3
#define EVENT_TICK 2
#define BACKGROUND_END 6
#define QUEUE_DEPTH 2
#define BURST 3
#define FIRST_WAIT 3
extern void lab_event(unsigned,unsigned,unsigned,unsigned);
extern void lab_trace_seal(unsigned);
typedef struct { unsigned id,value; } Item;
static TaskHandle_t worker_handle,bg_handle;
static QueueHandle_t queue;
static volatile unsigned armed,fired,hook_tick,woken_record,accepted[3],hook_done;
static TickType_t origin;
static unsigned worker_start,returns[3],values[3],ticks[3],background_end;
static volatile unsigned done[2];
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
static void until(unsigned offset){TickType_t now=xTaskGetTickCount();if(now<origin+offset)vTaskDelay(origin+offset-now);}
void vApplicationTickHook(void){
    if(!armed||fired)return;
    TickType_t tick=xTaskGetTickCountFromISR();
    if(tick-origin<EVENT_TICK)return;
    fired=1;hook_tick=tick;BaseType_t woken=pdFALSE;
    lab_event(91,0,tick,0);
    if(QUEUE_MODE){
        for(unsigned i=0;i<BURST;i++){
            Item item={i+1,10*(i+1)};
            accepted[i]=xQueueSendFromISR(queue,&item,&woken)==pdPASS;
            lab_event(92,item.id,item.value,accepted[i]);
        }
    }else vTaskNotifyGiveFromISR(worker_handle,&woken);
    woken_record=woken;lab_event(93,0,tick,woken_record);hook_done=1;
    /* Enclosing real tick handler consumes xTaskIncrementTick's
       pending switch decision. No second ISR yield here. */
}
static void worker(void *unused){
    (void)unused;worker_start=xTaskGetTickCount();
    for(unsigned i=0;i<(QUEUE_MODE?3:1);i++){
        if(QUEUE_MODE){
            Item item;
            returns[i]=xQueueReceive(queue,&item,i==0?FIRST_WAIT:2)==pdPASS;
            if(returns[i])values[i]=item.value+100;
        }else returns[i]=ulTaskNotifyTake(pdTRUE,8);
        ticks[i]=xTaskGetTickCount();lab_event(94,i,ticks[i],returns[i]);
    }
    done[0]=1;park();
}
static void bg(void *unused){
    (void)unused;until(1);
    for(unsigned i=0;i<5000000;i++){if(xTaskGetTickCount()>=origin+BACKGROUND_END)break;}
    background_end=xTaskGetTickCount();lab_event(95,0,background_end,0);done[1]=1;park();
}
static void reporter(void *unused){
    (void)unused;
    taskENTER_CRITICAL();origin=xTaskGetTickCount();armed=1;taskEXIT_CRITICAL();
    until(3);unsigned sampled=eTaskGetState(worker_handle);lab_event(96,0,xTaskGetTickCount(),sampled);
    until(18);configASSERT(hook_done&&done[0]&&done[1]);
    unsigned final=QUEUE_MODE?uxQueueMessagesWaiting(queue):0;
    unsigned horizon=xTaskGetTickCount();lab_trace_seal(horizon);
    printf("hook=%u woken=%u worker-start=%u state-at3=%u background-end=%u\n",hook_tick,woken_record,worker_start,sampled,background_end);
    if(QUEUE_MODE)printf("accepted=%u/%u/%u final=%u\n",accepted[0],accepted[1],accepted[2],final);
    for(unsigned i=0;i<(QUEUE_MODE?3:1);i++)printf("receive %u=%u/%u@%u\n",i,returns[i],values[i],ticks[i]);
    lab_event(100,QUEUE_MODE?3:1,final,horizon);park();
}
int main(void){
    configASSERT(QUEUE_MODE<=1&&(WORKER_PRIORITY==1||WORKER_PRIORITY==3)&&EVENT_TICK>=2&&EVENT_TICK<=4&&BACKGROUND_END>=4&&BACKGROUND_END<=6&&QUEUE_DEPTH>=1&&QUEUE_DEPTH<=3&&BURST>=2&&BURST<=3);
    if(QUEUE_MODE){queue=xQueueCreate(QUEUE_DEPTH,sizeof(Item));configASSERT(queue);}
    configASSERT(xTaskCreate(worker,"worker",256,0,WORKER_PRIORITY,&worker_handle)==pdPASS);
    configASSERT(xTaskCreate(bg,"background",256,0,2,&bg_handle)==pdPASS);
    configASSERT(xTaskCreate(reporter,"report",256,0,4,0)==pdPASS);
    lab_event(40,(unsigned)worker_handle,1,0);lab_event(40,(unsigned)bg_handle,2,0);
    vTaskStartScheduler();return 0;
}
