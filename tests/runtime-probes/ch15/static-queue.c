/* Independent memory-capability probe, not lesson content. */
#include <stdio.h>
#include <stdint.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#define USE_STATIC 0
#define DEPTH 4
extern void lab_event(unsigned kind,unsigned id,unsigned a,unsigned b);
extern void lab_trace_seal(unsigned tick);
typedef struct {unsigned seq,value;} Reading;
static StaticQueue_t control;
static uint8_t storage[DEPTH*sizeof(Reading)];
static volatile unsigned failures;
void vApplicationMallocFailedHook(void){if(failures<1000)failures++;}
void vApplicationTickHook(void){}
static void owner(void *p){
 (void)p;unsigned before=xPortGetFreeHeapSize(),min_before=xPortGetMinimumEverFreeHeapSize();
 QueueHandle_t queue;
 if(USE_STATIC)queue=xQueueCreateStatic(DEPTH,sizeof(Reading),storage,&control);
 else queue=xQueueCreate(DEPTH,sizeof(Reading));
 configASSERT(queue!=NULL);
 unsigned created=xPortGetFreeHeapSize(),min_created=xPortGetMinimumEverFreeHeapSize();
 lab_event(230,1,before,min_before);lab_event(230,2,created,min_created);
 unsigned sent=0,received=0,sum=0;
 for(unsigned i=1;i<=3;i++){
  Reading r={i,100+i};BaseType_t ok=xQueueSend(queue,&r,0);
  lab_event(231,i,r.seq,ok==pdPASS);configASSERT(ok==pdPASS);sent++;
 }
 for(unsigned i=1;i<=3;i++){
  Reading r;BaseType_t ok=xQueueReceive(queue,&r,0);configASSERT(ok==pdPASS&&r.seq==i&&r.value==100+i);
  received++;sum+=r.value;lab_event(232,i,r.seq,r.value);
 }
 configASSERT(uxQueueMessagesWaiting(queue)==0);
 vQueueDelete(queue);queue=NULL;
 unsigned restored=xPortGetFreeHeapSize(),min_restored=xPortGetMinimumEverFreeHeapSize();
 lab_event(230,3,restored,min_restored);
 configASSERT(failures==0&&restored==before&&min_created<=min_before&&min_restored<=min_created);
 if(USE_STATIC)configASSERT(created==before);
 else configASSERT(created<before);
 unsigned end=xTaskGetTickCount();lab_trace_seal(end);
 printf("static=%u depth=%u item-bytes=%u storage-bytes=%u control-bytes=%u\n",(unsigned)USE_STATIC,(unsigned)DEPTH,(unsigned)sizeof(Reading),(unsigned)sizeof(storage),(unsigned)sizeof(control));
 printf("heap before %u min %u; created %u min %u; restored %u min %u\n",before,min_before,created,min_created,restored,min_restored);
 printf("sent=%u received=%u sum=%u hook=%u\n",sent,received,sum,failures);
 lab_event(100,sent,received,end);for(;;)vTaskDelay(portMAX_DELAY);
}
int main(void){
 configASSERT(USE_STATIC==0||USE_STATIC==1);configASSERT(DEPTH>=4&&DEPTH<=6);
 configASSERT(xTaskCreate(owner,"owner",512,NULL,3,NULL)==pdPASS);vTaskStartScheduler();return 0;
}
