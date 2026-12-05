/* Independent host-only FreeRTOS liveness/copy/overload reference.
 * Host lock-free atomics are observation bookkeeping, not browser C claims.
 * Delays deliberately establish partial order, not a numerical tick oracle. */
#include <stdio.h>
#include <stdlib.h>
#include <stdatomic.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"
#include "queue.h"
#ifndef CASE
#define CASE 0
#endif
#ifndef EDIT
#define EDIT 0
#endif
_Static_assert(ATOMIC_INT_LOCK_FREE==2,"Native reference requires lock-free unsigned atomics");
static SemaphoreHandle_t r1,r2,barrier,signal,phase,ack;
static QueueHandle_t latest;
static TaskHandle_t low_handle;
static _Atomic unsigned done[2],success[2],second_called[2],timed_out[2],release_count[2];
static _Atomic unsigned low_started,low_gave,high_saw_give,attempts,accepted,received_count;
static unsigned received[3];
typedef struct {unsigned sequence,value;} Item;
static Item offered_item;
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
static void lock_a(void *p){
 (void)p;
 configASSERT(xSemaphoreTake(r1,40)==pdPASS);
 if(EDIT==1) vTaskDelay(15);
 else configASSERT(xSemaphoreTake(barrier,30)==pdPASS); /* B first owns R2. */
 second_called[0]=1;
 if(xSemaphoreTake(r2,20)==pdPASS){
  success[0]=1;configASSERT(xSemaphoreGive(r2)==pdPASS);release_count[0]++;
 }else timed_out[0]=1;
 configASSERT(xSemaphoreGive(r1)==pdPASS);release_count[0]++;
 done[0]=1;park();
}
static void lock_b(void *p){
 (void)p;
 SemaphoreHandle_t first=EDIT==1?r1:r2,second=EDIT==1?r2:r1;
 configASSERT(xSemaphoreTake(first,40)==pdPASS);
 if(EDIT!=1)configASSERT(xSemaphoreGive(barrier)==pdPASS);
 second_called[1]=1;
 if(xSemaphoreTake(second,EDIT==2?5:35)==pdPASS){
  success[1]=1;configASSERT(xSemaphoreGive(second)==pdPASS);release_count[1]++;
 }else timed_out[1]=1;
 configASSERT(xSemaphoreGive(first)==pdPASS);release_count[1]++;
 done[1]=1;park();
}
static void retry_high(void *p){
 (void)p;TickType_t start=xTaskGetTickCount();
 if(EDIT==2){
  attempts=1;success[0]=xSemaphoreTake(signal,30)==pdPASS;
 }else{
  /* Finite tick window AND attempt cap; no masked interrupts. */
  for(unsigned n=0;n<10000000 && xTaskGetTickCount()-start<12;n++){
   attempts++;if(xSemaphoreTake(signal,0)==pdPASS){success[0]=1;break;}
   if(EDIT==1)vTaskDelay(1);
  }
 }
 high_saw_give=low_gave;
 done[0]=1;park();
}
static void retry_low(void *p){
 (void)p;low_started=1;
 vTaskDelay(2);
 /* Record intent before the give (the high task may preempt the return). */
 low_gave=1;
 configASSERT(xSemaphoreGive(signal)==pdPASS);
 done[1]=1;park();
}
static void offer(unsigned seq){
 offered_item=(Item){seq,100+seq};
 BaseType_t result=EDIT?xQueueOverwrite(latest,&offered_item):xQueueSend(latest,&offered_item,0);
 if(result==pdPASS)accepted++;
 volatile Item *original=&offered_item;
 original->sequence=0;original->value=999;
 /* Force actual original-buffer stores; receiver has only queue copy. */
 configASSERT(original->sequence==0&&original->value==999);
}
static void burst_producer(void *p){
 (void)p;
 offer(1);configASSERT(xSemaphoreGive(phase)==pdPASS);configASSERT(xSemaphoreTake(ack,30)==pdPASS);
 offer(2);offer(3);offer(4);
 configASSERT(xSemaphoreGive(phase)==pdPASS);configASSERT(xSemaphoreTake(ack,30)==pdPASS);
 offer(5);configASSERT(xSemaphoreGive(phase)==pdPASS);configASSERT(xSemaphoreTake(ack,30)==pdPASS);
 done[0]=1;park();
}
static void burst_consumer(void *p){
 (void)p;
 for(unsigned i=0;i<3;i++){
  configASSERT(xSemaphoreTake(phase,30)==pdPASS);
  Item item;configASSERT(xQueueReceive(latest,&item,0)==pdPASS);
  configASSERT(item.sequence>=1&&item.sequence<=5&&item.value==100+item.sequence);
  received[i]=item.sequence;received_count++;
  configASSERT(xSemaphoreGive(ack)==pdPASS);
 }
 done[1]=1;park();
}
static void reporter(void *p){
 (void)p;vTaskDelay(70);configASSERT(done[0]&&done[1]);
 if(CASE==0){
  configASSERT(second_called[0]&&second_called[1]);
  const unsigned a=EDIT!=0,b=EDIT!=2;
  configASSERT(success[0]==a&&success[1]==b&&timed_out[0]==!a&&timed_out[1]==!b);
  configASSERT(release_count[0]==1+a&&release_count[1]==1+b&&uxSemaphoreGetCount(r1)==1&&uxSemaphoreGetCount(r2)==1);
  printf("PASS: native lock order edit=%u; completed=%u/%u; checked same-owner rollback and both mutexes restored\n",(unsigned)EDIT,a,b);
 }else if(CASE==1){
  configASSERT(low_started&&low_gave&&attempts>0);
  configASSERT(success[0]==(EDIT!=0)&&high_saw_give==(EDIT!=0)&&uxSemaphoreGetCount(signal)==(EDIT==0));
  if(EDIT==2)configASSERT(attempts==1);
  printf("PASS: native finite retry mode=%u; producer before high completion=%u; final signal=%u\n",(unsigned)EDIT,(unsigned)high_saw_give,(unsigned)uxSemaphoreGetCount(signal));
 }else{
  configASSERT(received_count==3&&received[0]==1&&received[1]==(EDIT?4:2)&&received[2]==5);
  configASSERT(accepted==(EDIT?5:3)&&uxQueueMessagesWaiting(latest)==0);
  printf("PASS: native length-one policy=%u; accepted=%u; copied received=1,%u,5; missing=2\n",(unsigned)EDIT,(unsigned)accepted,received[1]);
 }
 fflush(stdout);exit(0);
}
int main(void){
 if(CASE==0){
  r1=xSemaphoreCreateMutex();r2=xSemaphoreCreateMutex();barrier=xSemaphoreCreateBinary();
  configASSERT(r1&&r2&&barrier);
  configASSERT(xTaskCreate(lock_a,"a",2048,NULL,3,NULL)==pdPASS);
  configASSERT(xTaskCreate(lock_b,"b",2048,NULL,2,NULL)==pdPASS);
 }else if(CASE==1){
  signal=xSemaphoreCreateBinary();configASSERT(signal);
  configASSERT(xTaskCreate(retry_high,"high",2048,NULL,3,NULL)==pdPASS);
  configASSERT(xTaskCreate(retry_low,"low",2048,NULL,1,&low_handle)==pdPASS);
 }else{
  latest=xQueueCreate(1,sizeof(Item));phase=xSemaphoreCreateBinary();ack=xSemaphoreCreateBinary();configASSERT(latest&&phase&&ack);
  configASSERT(xTaskCreate(burst_producer,"produce",2048,NULL,3,NULL)==pdPASS);
  configASSERT(xTaskCreate(burst_consumer,"consume",2048,NULL,2,NULL)==pdPASS);
 }
 configASSERT(xTaskCreate(reporter,"report",2048,NULL,4,NULL)==pdPASS);
 vTaskStartScheduler();return 1;
}
