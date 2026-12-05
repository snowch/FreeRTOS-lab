/* Actual timer daemon APIs; no callback ISR, blocking work, or output. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "timers.h"
#define AUTO_RELOAD 1
#define PERIOD 2
#define LOAD_MODE 0
#define BACKGROUND_END 6
extern void lab_event(unsigned,unsigned,unsigned,unsigned);
extern void lab_trace_seal(unsigned);
static TimerHandle_t timers[2];
static unsigned ids[2]={0,1};
static TaskHandle_t daemon,worker_handle,bg_handle;
static TickType_t origin;
static unsigned n[2], ticks[2][6], context_ok[2][6], start_tick[2], worker_tick,bg_end;
static volatile unsigned done[2];
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
static void until(unsigned offset){TickType_t now=xTaskGetTickCount();if(now<origin+offset)vTaskDelay(origin+offset-now);}
static void callback(TimerHandle_t t){
    void *id=pvTimerGetTimerID(t);unsigned index=id==&ids[0]?0:1;
    configASSERT(id==&ids[index]&&t==timers[index]&&n[index]<6);
    unsigned k=n[index]++;
    ticks[index][k]=xTaskGetTickCount(); context_ok[index][k]=xTaskGetCurrentTaskHandle()==daemon;
    lab_event(91,index,ticks[index][k],context_ok[index][k]);
    if(LOAD_MODE)configASSERT(xTaskNotifyGive(worker_handle)==pdPASS);
}
static void worker(void *unused){(void)unused;configASSERT(ulTaskNotifyTake(pdTRUE,10)==1);worker_tick=xTaskGetTickCount();done[0]=1;park();}
static void bg(void *unused){(void)unused;until(1);for(unsigned i=0;i<5000000;i++)if(xTaskGetTickCount()>=origin+BACKGROUND_END)break;bg_end=xTaskGetTickCount();done[1]=1;park();}
static void reporter(void *unused){
    (void)unused;origin=xTaskGetTickCount();daemon=xTimerGetTimerDaemonTaskHandle();configASSERT(daemon);
    lab_event(40,(unsigned)daemon,3,0);
    for(unsigned i=0;i<(LOAD_MODE?1:2);i++){start_tick[i]=xTaskGetTickCount();configASSERT(xTimerStart(timers[i],0)==pdPASS);}
    until(7);
    if(LOAD_MODE){configASSERT(done[0]&&done[1]);}
    else for(unsigned i=0;i<2;i++)configASSERT(xTimerStop(timers[i],0)==pdPASS);
    until(9);
    for(unsigned i=0;i<(LOAD_MODE?1:2);i++)configASSERT(xTimerIsTimerActive(timers[i])==pdFALSE);
    unsigned horizon=xTaskGetTickCount();lab_trace_seal(horizon);
    printf("daemon priority=%u queue=%u\n",(unsigned)configTIMER_TASK_PRIORITY,(unsigned)configTIMER_QUEUE_LENGTH);
    for(unsigned i=0;i<(LOAD_MODE?1:2);i++){
        printf("timer %u start=%u calls=%u inactive=1\n",i,start_tick[i],n[i]);
        for(unsigned k=0;k<n[i];k++)printf("callback %u/%u tick=%u daemon=%u\n",i,k,ticks[i][k],context_ok[i][k]);
    }
    if(LOAD_MODE)printf("worker=%u background=%u\n",worker_tick,bg_end);
    lab_event(100,n[0],n[1],horizon);park();
}
int main(void){
    configASSERT(AUTO_RELOAD<=1&&PERIOD>=2&&PERIOD<=3&&LOAD_MODE<=1&&BACKGROUND_END>=2&&BACKGROUND_END<=6);
    timers[0]=xTimerCreate("one",3,pdFALSE,&ids[0],callback);configASSERT(timers[0]);
    if(LOAD_MODE){
        configASSERT(xTaskCreate(worker,"worker",256,0,1,&worker_handle)==pdPASS);
        configASSERT(xTaskCreate(bg,"background",256,0,2,&bg_handle)==pdPASS);
        lab_event(40,(unsigned)worker_handle,1,0);lab_event(40,(unsigned)bg_handle,2,0);
    }else {timers[1]=xTimerCreate("repeat",PERIOD,AUTO_RELOAD,&ids[1],callback);configASSERT(timers[1]);}
    configASSERT(xTaskCreate(reporter,"report",256,0,4,0)==pdPASS);
    vTaskStartScheduler();return 0;
}
void vApplicationTickHook(void){}
