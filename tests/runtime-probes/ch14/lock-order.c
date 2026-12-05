/* Independent bounded actual-kernel qualification; not learner content. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"
#define LOCK_ORDER 0
#define B_SECOND_WAIT 5
#define A_SECOND_WAIT 3
extern void lab_event(unsigned kind,unsigned id,unsigned a,unsigned b);
extern void lab_trace_seal(unsigned tick);
static SemaphoreHandle_t locks[2];
static TaskHandle_t handles[2];
static TickType_t origin;
static volatile unsigned done[2];
static unsigned completed[2],total;
typedef struct {unsigned id,resource,call,ret,success,give;} Op;
static Op ops[2][4];
static unsigned nops[2];
static void at(unsigned offset){TickType_t now=xTaskGetTickCount();if(now<origin+offset)vTaskDelay(origin+offset-now);}
static unsigned operation(unsigned worker,unsigned resource,unsigned wait,unsigned give){
 unsigned index=nops[worker]++;configASSERT(index<4);
 Op *r=&ops[worker][index];r->id=(worker+1)*100+index+1;r->resource=resource;
 r->give=give;r->call=xTaskGetTickCount();
 lab_event(200,r->id,r->resource,100*give+wait);
 lab_event(201,r->id,r->call,0);
 BaseType_t result=give?xSemaphoreGive(locks[resource-1]):xSemaphoreTake(locks[resource-1],wait);
 r->ret=xTaskGetTickCount();r->success=result==pdPASS;
 lab_event(202,r->id,r->ret,r->success);return r->success;
}
static void worker(void *p){
 unsigned id=(unsigned)p,first=1;
 if(id){if(LOCK_ORDER==0)first=2;}
 unsigned second=3-first;
 if(id)at(1);
 if(operation(id,first,8,0)){
  at(2);
  if(operation(id,second,id?B_SECOND_WAIT:A_SECOND_WAIT,0)){
   completed[id]=1;total++;
   configASSERT(operation(id,second,0,1));
  }
  configASSERT(operation(id,first,0,1));
 }
 done[id]=1;for(;;)vTaskDelay(portMAX_DELAY);
}
static void reporter(void *p){
 (void)p;origin=xTaskGetTickCount();lab_event(40,(unsigned)xTaskGetIdleTaskHandle(),0,0);
 at(3);
 for(unsigned i=0;i<2;i++)lab_event(61,(unsigned)handles[i],xTaskGetTickCount(),eTaskGetState(handles[i]));
 at(12);configASSERT(done[0]&&done[1]);
 unsigned r1=uxSemaphoreGetCount(locks[0]),r2=uxSemaphoreGetCount(locks[1]);
 configASSERT(r1==1&&r2==1&&total==completed[0]+completed[1]);
 unsigned end=xTaskGetTickCount();lab_trace_seal(end);
 for(unsigned i=0;i<2;i++)for(unsigned j=0;j<nops[i];j++){
  Op *r=&ops[i][j];printf("worker%u %s R%u call %u return %u status %u\n",i+1,r->give?"give":"take",r->resource,r->call,r->ret,r->success);
 }
 printf("completed A=%u B=%u total=%u final=%u/%u\n",completed[0],completed[1],total,r1,r2);
 lab_event(100,completed[0],completed[1],end);for(;;)vTaskDelay(portMAX_DELAY);
}
int main(void){
 configASSERT(LOCK_ORDER==0||LOCK_ORDER==1);configASSERT(B_SECOND_WAIT>=2&&B_SECOND_WAIT<=5);configASSERT(A_SECOND_WAIT>=2&&A_SECOND_WAIT<=4);
 locks[0]=xSemaphoreCreateMutex();locks[1]=xSemaphoreCreateMutex();configASSERT(locks[0]&&locks[1]);
 configASSERT(xTaskCreate(worker,"A",256,0,3,&handles[0])==pdPASS);
 configASSERT(xTaskCreate(worker,"B",256,(void*)1,2,&handles[1])==pdPASS);
 TaskHandle_t r;configASSERT(xTaskCreate(reporter,"report",320,0,4,&r)==pdPASS);
 lab_event(40,(unsigned)handles[0],1,0);lab_event(40,(unsigned)handles[1],2,0);lab_event(40,(unsigned)r,3,0);
 vTaskStartScheduler();return 0;
}
void vApplicationTickHook(void){}
