/* Actual selected-port stack fill scan, safe large requested stacks. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#define LOCAL_WORDS 16
#define STACK_WORDS 512
extern void lab_event(unsigned kind,unsigned id,unsigned a,unsigned b);
extern void lab_trace_seal(unsigned tick);
static volatile unsigned failures,done;
static TaskHandle_t worker_handle;
static unsigned checksum;
static TickType_t origin;
void vApplicationMallocFailedHook(void){if(failures<1000)failures++;}
void vApplicationTickHook(void){}
static void at(unsigned offset){TickType_t now=xTaskGetTickCount();if(now<origin+offset)vTaskDelay(origin+offset-now);}
static unsigned scratch(void){
 volatile unsigned local[LOCAL_WORDS];
 unsigned sum=0;
 for(unsigned i=0;i<LOCAL_WORDS;i++)local[i]=i+1;
 for(unsigned i=0;i<LOCAL_WORDS;i++)sum+=local[i];
 return sum;
}
static unsigned wrapper(void){volatile unsigned tag=0x12345678;unsigned result=scratch();configASSERT(tag==0x12345678);return result;}
static void worker(void *p){
 (void)p;at(2);checksum=wrapper();lab_event(234,1,xTaskGetTickCount(),checksum);done=1;
 for(;;)vTaskDelay(portMAX_DELAY);
}
static void reporter(void *p){
 (void)p;origin=xTaskGetTickCount();at(1);
 configASSERT(eTaskGetState(worker_handle)==eBlocked);
 unsigned before=uxTaskGetStackHighWaterMark(worker_handle);
 lab_event(235,1,xTaskGetTickCount(),before);
 at(4);configASSERT(done&&eTaskGetState(worker_handle)==eBlocked);
 unsigned after=uxTaskGetStackHighWaterMark(worker_handle);
 lab_event(235,2,xTaskGetTickCount(),after);
 configASSERT(failures==0&&after<=before&&after>0&&before<=STACK_WORDS&&checksum==LOCAL_WORDS*(LOCAL_WORDS+1)/2);
 unsigned end=xTaskGetTickCount();lab_trace_seal(end);
 printf("stack-words=%u word-bytes=%u requested-bytes=%u local-words=%u checksum=%u\n",(unsigned)STACK_WORDS,(unsigned)sizeof(StackType_t),(unsigned)(STACK_WORDS*sizeof(StackType_t)),(unsigned)LOCAL_WORDS,checksum);
 printf("watermark before=%u words after=%u words hook=%u\n",before,after,failures);
 lab_event(100,before,after,end);for(;;)vTaskDelay(portMAX_DELAY);
}
int main(void){
 configASSERT(LOCAL_WORDS>=16&&LOCAL_WORDS<=64);configASSERT(STACK_WORDS>=384&&STACK_WORDS<=512);
 configASSERT(xTaskCreate(worker,"worker",STACK_WORDS,NULL,2,&worker_handle)==pdPASS);
 configASSERT(xTaskCreate(reporter,"report",512,NULL,4,NULL)==pdPASS);vTaskStartScheduler();return 0;
}
