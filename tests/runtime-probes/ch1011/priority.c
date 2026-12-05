/* Independent bounded actual-kernel probe: not a published lesson starter. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

#define LOCK_MODE 1
#define HOLD_TICKS 3
#define MEDIUM_END 6
#define PREPARE_OUTSIDE 0

extern void lab_event(unsigned, unsigned, unsigned, unsigned);
extern void lab_trace_seal(unsigned);
static SemaphoreHandle_t gate;
static TaskHandle_t low_handle, middle_handle, high_handle;
static unsigned entry[2], leave[2], base[3], effective[3], state[3];
static unsigned count, checksum;
static volatile unsigned done[3];
static void park(void) { for (;;) vTaskDelay(portMAX_DELAY); }
static void until(unsigned tick) { TickType_t t=xTaskGetTickCount(); if(t<tick)vTaskDelay(tick-t); }
static void acquire(unsigned i) {
    if(LOCK_MODE) configASSERT(xSemaphoreTake(gate,10)==pdPASS);
    entry[i]=xTaskGetTickCount(); lab_event(91,i,entry[i],0);
}
static void release(unsigned i) {
    leave[i]=xTaskGetTickCount();lab_event(92,i,leave[i],0);
    if(LOCK_MODE) configASSERT(xSemaphoreGive(gate)==pdPASS);
}
static void update(unsigned n) {
    if(LOCK_MODE==2){ configASSERT(checksum==2*count);count+=n;checksum=2*count; }
}
static void low(void *unused) {
    (void)unused;
    if(PREPARE_OUTSIDE)until(HOLD_TICKS);
    acquire(0);
    if(!PREPARE_OUTSIDE)until(HOLD_TICKS);
    update(2);release(0);done[0]=1;park();
}
static void high(void *unused) {
    (void)unused;until(1);acquire(1);update(3);release(1);done[1]=1;park();
}
static void middle(void *unused) {
    (void)unused;until(2);
    while(xTaskGetTickCount()<MEDIUM_END){}
    done[2]=1;park();
}
static void sample(unsigned i) {
    base[i]=uxTaskBasePriorityGet(low_handle);
    effective[i]=uxTaskPriorityGet(low_handle);
    state[i]=eTaskGetState(low_handle);
    lab_event(93,i,base[i],effective[i]);
    lab_event(94,i,xTaskGetTickCount(),state[i]);
}
static void reporter(void *unused) {
    (void)unused;until(2);sample(0);until(HOLD_TICKS);sample(1);until(8);
    configASSERT(done[0]&&done[1]&&done[2]);sample(2);
    unsigned t=xTaskGetTickCount();lab_trace_seal(t);
    for(unsigned i=0;i<3;i++) printf("sample %u base=%u effective=%u state=%u\n",i,base[i],effective[i],state[i]);
    printf("low=%u..%u high=%u..%u record=%u/%u\n",entry[0],leave[0],entry[1],leave[1],count,checksum);
    lab_event(100,2,0,t);park();
}
int main(void) {
    configASSERT(LOCK_MODE<=2 && HOLD_TICKS>=3 && HOLD_TICKS<=4 && MEDIUM_END>HOLD_TICKS && MEDIUM_END<=6 && PREPARE_OUTSIDE<=1);
    if(LOCK_MODE==1){gate=xSemaphoreCreateBinary();configASSERT(gate&&xSemaphoreGive(gate)==pdPASS);}
    if(LOCK_MODE==2){gate=xSemaphoreCreateMutex();configASSERT(gate);}
    configASSERT(xTaskCreate(low,"low",256,0,1,&low_handle)==pdPASS);
    configASSERT(xTaskCreate(middle,"middle",256,0,2,&middle_handle)==pdPASS);
    configASSERT(xTaskCreate(high,"high",256,0,3,&high_handle)==pdPASS);
    configASSERT(xTaskCreate(reporter,"observer",256,0,4,0)==pdPASS);
    lab_event(40,(unsigned)low_handle,1,0);lab_event(40,(unsigned)middle_handle,2,0);lab_event(40,(unsigned)high_handle,3,0);
    vTaskStartScheduler();return 0;
}
void vApplicationTickHook(void){}
