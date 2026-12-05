/* Independent task-context notification probe, one recipient/slot, no ISR. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#define BITS_MODE 0
#define CLEAR 1
#define BURST 3
extern void lab_event(unsigned,unsigned,unsigned,unsigned);
extern void lab_trace_seal(unsigned);
static TaskHandle_t receiver;
static unsigned value[4], success[4], when[4], offers;
static volatile unsigned done[2];
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
static void until(unsigned tick){TickType_t t=xTaskGetTickCount();if(t<tick)vTaskDelay(tick-t);}
static void sender(void *unused){
    (void)unused;until(1);
    if(BITS_MODE){
        for(unsigned i=0;i<BURST;i++){configASSERT(xTaskNotify(receiver,1,eSetBits)==pdPASS);offers++;}
        configASSERT(xTaskNotify(receiver,2,eSetBits)==pdPASS);offers++;
        until(6);configASSERT(xTaskNotify(receiver,1,eSetBits)==pdPASS);offers++;
    }else for(unsigned i=0;i<BURST;i++){configASSERT(xTaskNotifyGive(receiver)==pdPASS);offers++;}
    done[0]=1;park();
}
static void receive(void *unused){
    (void)unused;until(3);
    for(unsigned i=0;i<(BITS_MODE?3:4);i++){
        lab_event(91,i,xTaskGetTickCount(),0);
        if(BITS_MODE){uint32_t v=0;success[i]=xTaskNotifyWait(0,CLEAR,&v,2)==pdTRUE;value[i]=success[i]?v:0;}
        else {value[i]=ulTaskNotifyTake(CLEAR,1);success[i]=value[i]!=0;}
        when[i]=xTaskGetTickCount();lab_event(92,i,when[i],value[i]);
    }
    done[1]=1;park();
}
static void reporter(void *unused){
    (void)unused;until(8);configASSERT(done[0]&&done[1]);unsigned t=xTaskGetTickCount();lab_trace_seal(t);
    printf("offers=%u\n",offers);
    for(unsigned i=0;i<(BITS_MODE?3:4);i++)printf("take %u=%u/%u@%u\n",i,success[i],value[i],when[i]);
    lab_event(100,BITS_MODE?3:4,offers,t);park();
}
int main(void){
    configASSERT(BITS_MODE<=1 && BURST>=1 && BURST<=4 && (BITS_MODE?CLEAR<=3:CLEAR<=1));
    configASSERT(xTaskCreate(receive,"receive",256,0,3,&receiver)==pdPASS);
    configASSERT(xTaskCreate(sender,"send",256,0,2,0)==pdPASS);
    configASSERT(xTaskCreate(reporter,"report",256,0,4,0)==pdPASS);
    vTaskStartScheduler();return 0;
}
void vApplicationTickHook(void){}
