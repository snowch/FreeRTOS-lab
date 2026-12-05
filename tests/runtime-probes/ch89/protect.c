#include <stdio.h>
#include <stdint.h>
#include "FreeRTOS.h"
#include "task.h"
#define PROTECTION_MODE 0
#define WORK_ITERATIONS 3000
#define RELEASE_TICKS 1
#define CAPTURE_TICKS 20
extern void lab_event(unsigned,unsigned,unsigned,unsigned);
extern void lab_trace_seal(unsigned);
static volatile unsigned counter=0,hook_calls=0;
static unsigned low_read,low_write,high_read,high_write,inside1,inside2,out1,out2,high_tick,done_low,done_high;
static TaskHandle_t low_task,high_task;
void vApplicationTickHook(void){if(hook_calls < 10000U) ++hook_calls;}
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
static void high(void *p){
    (void)p;vTaskDelay(RELEASE_TICKS);high_tick=xTaskGetTickCount();
    unsigned snapshot=counter; high_read=snapshot;lab_event(91,2,snapshot,high_tick);
    counter=snapshot+1;high_write=counter;lab_event(92,2,high_write,high_tick);
    done_high=1;park();
}
static void low(void *p){
    (void)p;out1=xTaskGetTickCount();
    if(PROTECTION_MODE==1){taskENTER_CRITICAL();}
    else if(PROTECTION_MODE==2){vTaskSuspendAll();}
    inside1=hook_calls;
    unsigned snapshot=counter;low_read=snapshot;lab_event(91,1,snapshot,inside1);
    volatile unsigned work=0;
    for(unsigned i=0;i<WORK_ITERATIONS;i++)work=work+1;
    counter=snapshot+1;low_write=counter;
    inside2=hook_calls;lab_event(92,1,low_write,inside2);
    if(PROTECTION_MODE==1){taskEXIT_CRITICAL();}
    else if(PROTECTION_MODE==2){(void)xTaskResumeAll();}
    out2=xTaskGetTickCount();done_low=1;park();
}
static void reporter(void *p){
    (void)p;vTaskDelay(CAPTURE_TICKS);configASSERT(done_low&&done_high);
    unsigned horizon=xTaskGetTickCount();lab_trace_seal(horizon);
    printf("mode=%u work=%u final=%u low=%u/%u high=%u/%u\n",PROTECTION_MODE,WORK_ITERATIONS,counter,low_read,low_write,high_read,high_write);
    printf("hook inside=%u/%u outside ticks=%u/%u high tick=%u\n",inside1,inside2,out1,out2,high_tick);
    lab_event(100,counter,inside2-inside1,horizon);park();
}
int main(void){
 configASSERT(PROTECTION_MODE>=0&&PROTECTION_MODE<=2);
 configASSERT(WORK_ITERATIONS>=10&&WORK_ITERATIONS<=6000);
 configASSERT(RELEASE_TICKS==1&&CAPTURE_TICKS==20);
 configASSERT(sizeof(unsigned)==4 && (((uintptr_t)&hook_calls)&3U)==0U);
 configASSERT(xTaskCreate(low,"L",256,0,2,&low_task)==pdPASS);configASSERT(xTaskCreate(high,"H",256,0,3,&high_task)==pdPASS);
    configASSERT(xTaskCreate(reporter,"R",256,0,4,0)==pdPASS);
    lab_event(40,(unsigned)low_task,1,0);lab_event(40,(unsigned)high_task,2,0);vTaskStartScheduler();return 0;}
