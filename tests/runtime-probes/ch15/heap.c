/* Bounded real heap_4 allocation/failure/recovery, not host exhaustion. */
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#define BLOCK_BYTES 8192
#define ATTEMPT_LIMIT 12
#define RECOVERY_BYTES 1024
extern void lab_event(unsigned kind,unsigned id,unsigned a,unsigned b);
extern void lab_trace_seal(unsigned tick);
static volatile unsigned failures;
void vApplicationMallocFailedHook(void){if(failures<1000)failures++;}
void vApplicationTickHook(void){}
static void *owned[ATTEMPT_LIMIT];
static unsigned free_after[ATTEMPT_LIMIT],min_after[ATTEMPT_LIMIT],status[ATTEMPT_LIMIT];
static void owner(void *p){
 (void)p;
 unsigned start=xPortGetFreeHeapSize(),initial_min=xPortGetMinimumEverFreeHeapSize(),initial_hook=failures;
 HeapStats_t before_stats;vPortGetHeapStats(&before_stats);
 unsigned successes=0,attempts=0,checksum=0;
 for(unsigned i=0;i<ATTEMPT_LIMIT;i++){
  void *block=pvPortMalloc(BLOCK_BYTES);
  status[i]=block!=NULL;
  free_after[i]=xPortGetFreeHeapSize();min_after[i]=xPortGetMinimumEverFreeHeapSize();
  lab_event(233,i+1,BLOCK_BYTES,status[i]);lab_event(230,i+1,free_after[i],min_after[i]);
  attempts++;
  if(!block)break;
  owned[successes++]=block;
  volatile unsigned char *bytes=block;
  bytes[0]=(unsigned char)(i+1);bytes[BLOCK_BYTES-1]=(unsigned char)(i+2);
  checksum+=bytes[0]+bytes[BLOCK_BYTES-1];
 }
 unsigned failed=attempts>successes,observed_hook=failures-initial_hook;
 configASSERT(observed_hook==failed);
 HeapStats_t exhausted;vPortGetHeapStats(&exhausted);
 unsigned low=xPortGetMinimumEverFreeHeapSize();
 for(unsigned i=0;i<successes;i++){
  configASSERT(owned[i]!=NULL);vPortFree(owned[i]);owned[i]=NULL;
 }
 unsigned restored=xPortGetFreeHeapSize(),restored_min=xPortGetMinimumEverFreeHeapSize();
 configASSERT(restored==start&&restored_min<=low&&low<=initial_min);
 void *recovery=pvPortMalloc(RECOVERY_BYTES);configASSERT(recovery!=NULL);
 volatile unsigned char *small=recovery;small[0]=17;small[RECOVERY_BYTES-1]=19;unsigned recovery_sum=small[0]+small[RECOVERY_BYTES-1];
 vPortFree(recovery);recovery=NULL;
 unsigned final=xPortGetFreeHeapSize(),final_min=xPortGetMinimumEverFreeHeapSize();
 configASSERT(final==start&&final_min<=restored_min&&failures-initial_hook==failed);
 unsigned end=xTaskGetTickCount();lab_trace_seal(end);
 printf("pool=%u start=%u initial-min=%u largest-before=%u\n",(unsigned)configTOTAL_HEAP_SIZE,start,initial_min,(unsigned)before_stats.xSizeOfLargestFreeBlockInBytes);
 for(unsigned i=0;i<attempts;i++)printf("attempt%u bytes=%u ok=%u free=%u min=%u\n",i+1,(unsigned)BLOCK_BYTES,status[i],free_after[i],min_after[i]);
 printf("successes=%u attempts=%u failed=%u hook=%u checksum=%u largest-after=%u\n",successes,attempts,failed,observed_hook,checksum,(unsigned)exhausted.xSizeOfLargestFreeBlockInBytes);
 printf("restored=%u min=%u recovery=%u final=%u min=%u\n",restored,restored_min,recovery_sum,final,final_min);
 lab_event(100,successes,failed,end);for(;;)vTaskDelay(portMAX_DELAY);
}
int main(void){
 configASSERT(BLOCK_BYTES>=4096&&BLOCK_BYTES<=16384);configASSERT(ATTEMPT_LIMIT==12&&RECOVERY_BYTES==1024);
 configASSERT(xTaskCreate(owner,"owner",512,NULL,3,NULL)==pdPASS);vTaskStartScheduler();return 0;
}
