#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"
#define CASE 0
#define LONG_WAIT 0
extern void lab_event(unsigned,unsigned,unsigned,unsigned);
extern void lab_trace_seal(unsigned);
static SemaphoreHandle_t s;
static TaskHandle_t a,b,c;
static unsigned takeR[3],takeT[3],giveR[3],giveT[3],state1,count1;
static unsigned count,checksum,doneA,doneB,doneC;
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
static void take(unsigned i,unsigned wait){takeR[i]=xSemaphoreTake(s,wait)==pdTRUE;takeT[i]=xTaskGetTickCount();lab_event(83,i,takeT[i],takeR[i]);}
static void give(unsigned i){giveR[i]=xSemaphoreGive(s)==pdTRUE;giveT[i]=xTaskGetTickCount();lab_event(83,10+i,giveT[i],giveR[i]);}
static void A(void*p){(void)p;
 if(CASE==0){take(0,4);vTaskDelay(4);take(1,0);take(2,2);}
 else if(CASE==1){take(0,0);if(takeR[0]){vTaskDelay(4);give(0);}}
 else {take(0,0);if(takeR[0]){count+=2;vTaskDelay(4);checksum=2*count;give(0);}}
 doneA=1;park();
}
static void B(void*p){(void)p;
 if(CASE==0){vTaskDelay(2);give(0);vTaskDelay(1);give(1);vTaskDelay(LONG_WAIT?4:1);give(2);}
 else if(CASE==1){take(1,0);if(takeR[1]){vTaskDelay(6);give(1);}}
 else {vTaskDelay(1);take(1,LONG_WAIT?5:2);if(takeR[1]){configASSERT(checksum==2*count);count+=3;checksum=2*count;give(1);}}
 doneB=1;park();
}
static void C(void*p){(void)p;if(CASE==1){take(2,LONG_WAIT?5:3);if(takeR[2]){vTaskDelay(2);give(2);}}doneC=1;park();}
static void reporter(void*p){(void)p;
 unsigned initial=uxSemaphoreGetCount(s);
 if(CASE==1)configASSERT(xSemaphoreGive(s)==pdFALSE&&uxSemaphoreGetCount(s)==initial);
 if(CASE==0)configASSERT(xSemaphoreTake(s,0)==pdFALSE&&uxSemaphoreGetCount(s)==0);
 vTaskDelay(CASE==2?2:1);
 state1=eTaskGetState(CASE==0?a:CASE==1?c:b);
 count1=uxSemaphoreGetCount(s);lab_event(61,0,xTaskGetTickCount(),state1);lab_event(85,0,xTaskGetTickCount(),count1);
 vTaskDelay(12);configASSERT(doneA&&doneB&&doneC);
 unsigned final=uxSemaphoreGetCount(s),horizon=xTaskGetTickCount();lab_trace_seal(horizon);
 printf("case=%u edit=%u initial=%u sample state=%u count=%u final=%u\n",CASE,LONG_WAIT,initial,state1,count1,final);
 for(unsigned i=0;i<3;i++)printf("i=%u take=%u@%u give=%u@%u\n",i,takeR[i],takeT[i],giveR[i],giveT[i]);
 printf("protected record=%u/%u\n",count,checksum);lab_event(100,final,count,horizon);park();
}
int main(void){configASSERT(CASE>=0&&CASE<=2&&(LONG_WAIT==0||LONG_WAIT==1));s=CASE==0?xSemaphoreCreateBinary():CASE==1?xSemaphoreCreateCounting(2,2):xSemaphoreCreateMutex();
 configASSERT(s!=0);configASSERT(xTaskCreate(A,"A",256,0,3,&a)==pdPASS);configASSERT(xTaskCreate(B,"B",256,0,2,&b)==pdPASS);
 configASSERT(xTaskCreate(C,"C",256,0,1,&c)==pdPASS);configASSERT(xTaskCreate(reporter,"R",256,0,4,0)==pdPASS);
 vTaskStartScheduler();return 0;}
void vApplicationTickHook(void){}
