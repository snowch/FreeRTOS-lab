/* Independent actual kernel fixture for response/blocking capability. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

#define HOLD_END_TICK 4
#define WORK_LIMIT 100000
#define RELEASE_TICK 1
#define RELATIVE_DEADLINE 3
extern void lab_event(unsigned kind,unsigned id,unsigned a,unsigned b);
extern void lab_trace_seal(unsigned tick);

static SemaphoreHandle_t lock;
static TaskHandle_t low_handle,high_handle;
static TickType_t origin;
static volatile unsigned low_done,high_done;
static unsigned lo_take,lo_give,lo_return,hi_release,hi_take_call,hi_take_return;
static unsigned hi_give_call,hi_give_return,work_start,work_end,work_reached,iterations;
static unsigned lo_taken,lo_given,hi_taken,hi_given;
static unsigned sample_tick,sample_base,sample_effective,sample_low,sample_high;
static void at(unsigned offset)
{
    TickType_t now=xTaskGetTickCount();
    if(now<origin+offset)vTaskDelay(origin+offset-now);
}
static unsigned tick(void){return (unsigned)(xTaskGetTickCount()-origin);}
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
static void low(void *arg)
{
    (void)arg;
    lo_take=tick();lab_event(251,1,lo_take,1);
    lo_taken=xSemaphoreTake(lock,0)==pdPASS;lab_event(252,1,tick(),lo_taken);
    if(lo_taken){
        at(HOLD_END_TICK);
        lo_give=tick();lab_event(251,1,lo_give,2);
        lo_given=xSemaphoreGive(lock)==pdPASS;
        lo_return=tick();lab_event(253,1,lo_return,lo_given);
    }
    low_done=1;park();
}
static void high(void *arg)
{
    (void)arg;at(RELEASE_TICK);
    hi_release=tick();lab_event(254,2,RELEASE_TICK,hi_release);
    hi_take_call=tick();lab_event(251,2,hi_take_call,1);
    hi_taken=xSemaphoreTake(lock,8)==pdPASS;
    hi_take_return=tick();lab_event(252,2,hi_take_return,hi_taken);
    if(hi_taken){
        hi_give_call=tick();lab_event(251,2,hi_give_call,2);
        hi_given=xSemaphoreGive(lock)==pdPASS;
        hi_give_return=tick();lab_event(253,2,hi_give_return,hi_given);
        if(hi_given){
            work_start=tick();lab_event(255,1,work_start,WORK_LIMIT);
            while(iterations<WORK_LIMIT){
                if(tick()>=work_start+1){work_reached=1;break;}
                ++iterations;
            }
            work_end=tick();lab_event(255,2,work_end,work_reached);
            lab_event(256,2,iterations,work_reached);
        }
    }
    high_done=1;park();
}
static void reporter(void *arg)
{
    (void)arg;origin=xTaskGetTickCount();
    lab_event(257,0,(unsigned)origin,HOLD_END_TICK);
    at(2);
    sample_tick=tick();sample_base=uxTaskBasePriorityGet(low_handle);
    sample_effective=uxTaskPriorityGet(low_handle);
    sample_low=(unsigned)eTaskGetState(low_handle);
    sample_high=(unsigned)eTaskGetState(high_handle);
    lab_event(258,1,sample_tick,sample_base);lab_event(259,1,sample_effective,sample_low);
    lab_event(259,2,sample_high,0);
    at(9);
    configASSERT(low_done&&high_done&&lo_taken&&lo_given&&hi_taken&&hi_given);
    configASSERT(lo_take<=hi_take_call&&hi_take_call<=hi_take_return&&lo_give<=hi_take_return);
    configASSERT(eTaskGetState(low_handle)==eBlocked&&eTaskGetState(high_handle)==eBlocked);
    unsigned due=RELEASE_TICK+RELATIVE_DEADLINE,horizon=tick();
    lab_trace_seal((unsigned)xTaskGetTickCount());
    printf("hold planned=%u release planned=%u actual=%u due=%u\n",(unsigned)HOLD_END_TICK,(unsigned)RELEASE_TICK,hi_release,due);
    printf("low take=%u give-call=%u give-return=%u ok=%u/%u\n",lo_take,lo_give,lo_return,lo_taken,lo_given);
    printf("high take-call=%u take-return=%u give-call=%u give-return=%u ok=%u/%u\n",hi_take_call,hi_take_return,hi_give_call,hi_give_return,hi_taken,hi_given);
    printf("sample=%u low base=%u effective=%u state=%u high state=%u\n",sample_tick,sample_base,sample_effective,sample_low,sample_high);
    printf("work start=%u end=%u reached=%u iterations=%u\n",work_start,work_end,work_reached,iterations);
    if(work_reached)printf("completion=%u response nominal=%u actual=%u miss=%u\n",work_end,work_end-RELEASE_TICK,work_end-hi_release,work_end>due);
    else printf("guard exhausted; response incomplete\n");
    lab_event(100,work_reached,work_end,(unsigned)(origin+horizon));park();
}
void vApplicationTickHook(void){}
int main(void)
{
    configASSERT(HOLD_END_TICK>=2&&HOLD_END_TICK<=5&&WORK_LIMIT>=1&&WORK_LIMIT<=100000);
    lock=xSemaphoreCreateMutex();configASSERT(lock!=NULL);
    configASSERT(xTaskCreate(low,"low",512,NULL,1,&low_handle)==pdPASS);
    configASSERT(xTaskCreate(high,"high",512,NULL,3,&high_handle)==pdPASS);
    configASSERT(xTaskCreate(reporter,"report",512,NULL,4,NULL)==pdPASS);
    vTaskStartScheduler();return 0;
}
