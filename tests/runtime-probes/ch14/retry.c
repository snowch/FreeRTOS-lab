/* Independent finite binary-signal qualification; not learner content. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"
#define RETRY_MODE 0
#define RETRY_GAP 1
#define RETRY_WINDOW 6
extern void lab_event(unsigned kind,unsigned id,unsigned a,unsigned b);
extern void lab_trace_seal(unsigned tick);
static SemaphoreHandle_t signal;
static TaskHandle_t low_handle;
static TickType_t origin;
static volatile unsigned done[2];
static unsigned attempts,first,last,success,high_end,low_start,give_call,give_ret,given;
static void at(unsigned offset){TickType_t now=xTaskGetTickCount();if(now<origin+offset)vTaskDelay(origin+offset-now);}
static void high(void *p){
 (void)p;first=xTaskGetTickCount();lab_event(210,1,first,RETRY_MODE);
 if(RETRY_MODE==2){attempts=1;last=first;success=xSemaphoreTake(signal,RETRY_WINDOW)==pdPASS;}
 else{
  for(unsigned i=0;i<100000&&xTaskGetTickCount()<origin+RETRY_WINDOW;++i){
   last=xTaskGetTickCount();attempts++;
   success=xSemaphoreTake(signal,0)==pdPASS;
   if(success)break;
   if(RETRY_MODE==1)vTaskDelay(RETRY_GAP);
  }
 }
 high_end=xTaskGetTickCount();lab_event(211,1,high_end,success);lab_event(212,1,attempts,last);
 done[0]=1;for(;;)vTaskDelay(portMAX_DELAY);
}
static void low(void *p){
 (void)p;low_start=xTaskGetTickCount();lab_event(210,2,low_start,0);at(2);give_call=xTaskGetTickCount();
 lab_event(213,2,give_call,0);given=xSemaphoreGive(signal)==pdPASS;give_ret=xTaskGetTickCount();
 lab_event(214,2,give_ret,given);done[1]=1;for(;;)vTaskDelay(portMAX_DELAY);
}
static void reporter(void *p){
 (void)p;origin=xTaskGetTickCount();lab_event(40,(unsigned)xTaskGetIdleTaskHandle(),0,0);
 at(1);lab_event(61,(unsigned)low_handle,xTaskGetTickCount(),eTaskGetState(low_handle));
 at(3);lab_event(61,(unsigned)low_handle,xTaskGetTickCount(),eTaskGetState(low_handle));
 at(9);configASSERT(done[0]&&done[1]&&given);
 unsigned final=uxSemaphoreGetCount(signal);configASSERT(final==1-success);
 unsigned end=xTaskGetTickCount();lab_trace_seal(end);
 printf("mode=%u attempts=%u first=%u last=%u high-end=%u success=%u\n",(unsigned)RETRY_MODE,attempts,first,last,high_end,success);
 printf("low-start=%u give-call=%u give-return=%u accepted=%u final=%u\n",low_start,give_call,give_ret,given,final);
 lab_event(100,success,final,end);for(;;)vTaskDelay(portMAX_DELAY);
}
int main(void){
 configASSERT(RETRY_MODE>=0&&RETRY_MODE<=2);configASSERT(RETRY_GAP>=1&&RETRY_GAP<=2);configASSERT(RETRY_WINDOW==6);
 signal=xSemaphoreCreateBinary();configASSERT(signal);
 TaskHandle_t h,r;configASSERT(xTaskCreate(high,"high",256,0,3,&h)==pdPASS);
 configASSERT(xTaskCreate(low,"low",256,0,1,&low_handle)==pdPASS);configASSERT(xTaskCreate(reporter,"report",320,0,4,&r)==pdPASS);
 lab_event(40,(unsigned)h,1,0);lab_event(40,(unsigned)low_handle,2,0);lab_event(40,(unsigned)r,3,0);
 vTaskStartScheduler();return 0;
}
void vApplicationTickHook(void){}
