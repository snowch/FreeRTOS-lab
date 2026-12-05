/* Internal required qualification scenario, not a learner route. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "timers.h"

extern void lab_event(unsigned,unsigned,unsigned,unsigned);
extern void lab_trace_seal(unsigned);
static TimerHandle_t timer;
static volatile unsigned calls;
static unsigned callback_tick;
static void callback(TimerHandle_t t) {
    configASSERT(t==timer);
    configASSERT(xTaskGetCurrentTaskHandle()==xTimerGetTimerDaemonTaskHandle());
    callback_tick=xTaskGetTickCount();++calls;
}
static void report(void *unused){
    (void)unused;
    configASSERT(xTimerStart(timer,0)==pdPASS);
    vTaskDelay(4);
    configASSERT(calls==1&&xTimerIsTimerActive(timer)==pdFALSE);
    unsigned horizon=xTaskGetTickCount();lab_trace_seal(horizon);
    printf("actual timer service called once at tick %u\n",callback_tick);
    lab_event(100,calls,callback_tick,horizon);
    for(;;)vTaskDelay(portMAX_DELAY);
}
int main(void){
    timer=xTimerCreate("probe",2,pdFALSE,0,callback);
    configASSERT(timer!=NULL);
    configASSERT(xTaskCreate(report,"report",256,0,4,0)==pdPASS);
    vTaskStartScheduler();return 0;
}
void vApplicationTickHook(void){}
