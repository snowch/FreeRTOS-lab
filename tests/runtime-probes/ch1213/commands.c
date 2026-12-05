/* Actual timer command acceptance and callback correspondence, no private queue introspection. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "timers.h"
#define COMMAND_WAIT 0
#define START_COUNT 5
extern void lab_event(unsigned,unsigned,unsigned,unsigned);
extern void lab_trace_seal(unsigned);
static TimerHandle_t timers[5];
static unsigned ids[5]={0,1,2,3,4};
static unsigned call[5],returned[5],accepted[5],callbacks[5],callback_tick[5];
static TaskHandle_t daemon;
static volatile unsigned done;
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
static void callback(TimerHandle_t t){
    unsigned index=0;
    while(index<5 && pvTimerGetTimerID(t)!=&ids[index])++index;
    configASSERT(index<5&&timers[index]==t&&xTaskGetCurrentTaskHandle()==daemon);
    ++callbacks[index];callback_tick[index]=xTaskGetTickCount();lab_event(92,index,callback_tick[index],callbacks[index]);
}
static void producer(void *unused){
    (void)unused;vTaskDelay(1);
    for(unsigned i=0;i<START_COUNT;i++){
        call[i]=xTaskGetTickCount();accepted[i]=xTimerStart(timers[i],COMMAND_WAIT)==pdPASS;
        returned[i]=xTaskGetTickCount();lab_event(91,i,returned[i],accepted[i]);
    }done=1;park();
}
static void report(void *unused){
    (void)unused;daemon=xTimerGetTimerDaemonTaskHandle();configASSERT(daemon);
    lab_event(40,(unsigned)daemon,3,0);vTaskDelay(9);configASSERT(done);
    unsigned total=0,invocations=0;
    for(unsigned i=0;i<5;i++){
        configASSERT(xTimerIsTimerActive(timers[i])==pdFALSE&&callbacks[i]==accepted[i]);
        total+=accepted[i];invocations+=callbacks[i];
    }
    unsigned horizon=xTaskGetTickCount();lab_trace_seal(horizon);
    printf("daemon priority=%u queue=%u\n",(unsigned)configTIMER_TASK_PRIORITY,(unsigned)configTIMER_QUEUE_LENGTH);
    for(unsigned i=0;i<5;i++)printf("timer %u accepted=%u call=%u/%u callbacks=%u@%u\n",i,accepted[i],call[i],returned[i],callbacks[i],callback_tick[i]);
    printf("accepted=%u callbacks=%u\n",total,invocations);
    lab_event(100,total,invocations,horizon);park();
}
int main(void){
    configASSERT(COMMAND_WAIT<=2&&START_COUNT>=2&&START_COUNT<=5);
    for(unsigned i=0;i<5;i++){timers[i]=xTimerCreate("one",3,pdFALSE,&ids[i],callback);configASSERT(timers[i]);}
    configASSERT(xTaskCreate(producer,"producer",256,0,3,0)==pdPASS);
    configASSERT(xTaskCreate(report,"report",256,0,4,0)==pdPASS);
    vTaskStartScheduler();return 0;
}
void vApplicationTickHook(void){}
