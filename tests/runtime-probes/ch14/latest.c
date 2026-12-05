/* Independent actual length-one copy/overwrite qualification. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#define OVERLOAD_POLICY 0
#define PRODUCER_GAP 1
extern void lab_event(unsigned kind,unsigned id,unsigned a,unsigned b);
extern void lab_trace_seal(unsigned tick);
typedef struct {unsigned sequence,value;} Item;
static QueueHandle_t queue;
static TickType_t origin;
static volatile unsigned done[2];
static unsigned send_status[5],send_ticks[5];
static Item received[6];
static unsigned received_ticks[6],received_count;
static void at(unsigned offset){TickType_t now=xTaskGetTickCount();if(now<origin+offset)vTaskDelay(origin+offset-now);}
static void producer(void *p){
 (void)p;Item item;
 for(unsigned i=0;i<5;i++){
  at(i*PRODUCER_GAP);
  item.sequence=i+1;item.value=100+i+1;
  send_ticks[i]=xTaskGetTickCount();lab_event(220,i+1,send_ticks[i],item.value);
  BaseType_t result=OVERLOAD_POLICY?xQueueOverwrite(queue,&item):xQueueSend(queue,&item,0);
  send_status[i]=result==pdPASS;lab_event(221,i+1,xTaskGetTickCount(),send_status[i]);
  item.sequence=0;item.value=999;lab_event(222,i+1,item.sequence,item.value);
 }
 done[0]=1;for(;;)vTaskDelay(portMAX_DELAY);
}
static void consumer(void *p){
 (void)p;Item item;
 for(unsigned i=0;i<6;i++){
  at(i*3);BaseType_t status=xQueueReceive(queue,&item,0);unsigned tick=xTaskGetTickCount();
  lab_event(223,i+1,tick,status==pdPASS);
  if(status==pdPASS){
   configASSERT(item.sequence>=1&&item.sequence<=5&&item.value==100+item.sequence);
   received[received_count].sequence=item.sequence;received[received_count].value=item.value;
   received_ticks[received_count++]=tick;lab_event(224,i+1,item.sequence,item.value);
  }
 }
 done[1]=1;for(;;)vTaskDelay(portMAX_DELAY);
}
static void reporter(void *p){
 (void)p;origin=xTaskGetTickCount();at(17);configASSERT(done[0]&&done[1]);
 unsigned final=uxQueueMessagesWaiting(queue);configASSERT(final==0);
 unsigned accepted=0,skips=0,last=0;for(unsigned i=0;i<5;i++)accepted+=send_status[i];
 for(unsigned i=0;i<received_count;i++){configASSERT(received[i].sequence>last);skips+=received[i].sequence-last-1;last=received[i].sequence;}
 skips+=5-last;configASSERT(skips==5-received_count);
 unsigned end=xTaskGetTickCount();lab_trace_seal(end);
 for(unsigned i=0;i<5;i++)printf("offer%u tick=%u status=%u\n",i+1,send_ticks[i],send_status[i]);
 for(unsigned i=0;i<received_count;i++)printf("receive%u tick=%u value=%u\n",received[i].sequence,received_ticks[i],received[i].value);
 printf("accepted=%u received=%u missing=%u final=%u\n",accepted,received_count,skips,final);
 lab_event(100,accepted,received_count,end);for(;;)vTaskDelay(portMAX_DELAY);
}
int main(void){
 configASSERT(OVERLOAD_POLICY==0||OVERLOAD_POLICY==1);configASSERT(PRODUCER_GAP>=1&&PRODUCER_GAP<=3);
 queue=xQueueCreate(1,sizeof(Item));configASSERT(queue);
 TaskHandle_t p,c,r;configASSERT(xTaskCreate(producer,"producer",256,0,3,&p)==pdPASS);
 configASSERT(xTaskCreate(consumer,"consumer",256,0,2,&c)==pdPASS);
 configASSERT(xTaskCreate(reporter,"report",320,0,4,&r)==pdPASS);
 lab_event(40,(unsigned)p,1,0);lab_event(40,(unsigned)c,2,0);lab_event(40,(unsigned)r,3,0);
 vTaskStartScheduler();return 0;
}
void vApplicationTickHook(void){}
