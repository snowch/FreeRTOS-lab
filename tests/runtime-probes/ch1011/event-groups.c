/* Independent actual event group probe with separate calls and samples. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "event_groups.h"
#define SHARED 0
#define WAIT_ALL 1
#define CLEAR 1
#define WAIT_TICKS 5
#define SECOND_SET 0
extern void lab_event(unsigned,unsigned,unsigned,unsigned);
extern void lab_trace_seal(unsigned);
static EventGroupHandle_t group;
static unsigned value[3], when[3], offered, set_return[3];
static volatile unsigned done[3];
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
static void until(unsigned tick){TickType_t t=xTaskGetTickCount();if(t<tick)vTaskDelay(tick-t);}
static void wait_bits(unsigned i,EventBits_t mask,unsigned wait){
    lab_event(91,i,xTaskGetTickCount(),mask);
    value[i]=xEventGroupWaitBits(group,mask,CLEAR,WAIT_ALL,wait);
    when[i]=xTaskGetTickCount();lab_event(92,i,when[i],value[i]);
}
static void set_bits(EventBits_t bits){
    lab_event(93,offered,xTaskGetTickCount(),bits);
    set_return[offered++]=xEventGroupSetBits(group,bits);
}
static void high(void *unused){
    (void)unused;wait_bits(0,SHARED?1:3,WAIT_TICKS);
    if(SHARED){until(3);wait_bits(2,1,2);}
    done[0]=1;park();
}
static void low(void *unused){
    (void)unused;wait_bits(1,1,WAIT_TICKS);done[1]=1;park();
}
static void setter(void *unused){
    (void)unused;until(2);set_bits(1);
    if(!SHARED){until(3);set_bits(1);until(4);set_bits(2);}
    else if(SECOND_SET){until(4);set_bits(1);}
    done[2]=1;park();
}
static void reporter(void *unused){
    (void)unused;until(7);configASSERT(done[0]&&done[2]&&(!SHARED||done[1]));
    unsigned final=xEventGroupGetBits(group),t=xTaskGetTickCount();lab_trace_seal(t);
    printf("sets=%u final=%u\n",offered,final);
    printf("H=%u@%u\n",value[0],when[0]);
    if(SHARED)printf("L=%u@%u H2=%u@%u\n",value[1],when[1],value[2],when[2]);
    for(unsigned i=0;i<offered;i++)printf("set return %u=%u\n",i,set_return[i]);
    lab_event(100,SHARED?3:1,final,t);park();
}
int main(void){
    configASSERT(SHARED<=1&&WAIT_ALL<=1&&CLEAR<=1&&WAIT_TICKS>=3&&WAIT_TICKS<=5&&SECOND_SET<=1);
    group=xEventGroupCreate();configASSERT(group&&xEventGroupGetBits(group)==0);
    configASSERT(xTaskCreate(high,"high",256,0,3,0)==pdPASS);
    if(SHARED)configASSERT(xTaskCreate(low,"low",256,0,2,0)==pdPASS);
    configASSERT(xTaskCreate(setter,"set",256,0,1,0)==pdPASS);
    configASSERT(xTaskCreate(reporter,"report",256,0,4,0)==pdPASS);
    vTaskStartScheduler();return 0;
}
void vApplicationTickHook(void){}
