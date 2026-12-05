/* Independent native host heap/static queue reference, never a host-stack
 * watermark oracle or a physical/emulated byte count comparison. */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <stdatomic.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#ifndef USE_STATIC
#define USE_STATIC 0
#endif
#ifndef DEPTH
#define DEPTH 4
#endif
typedef struct {unsigned sequence,value;} Reading;
static StaticQueue_t queue_control;
static uint8_t queue_storage[DEPTH*sizeof(Reading)];
static _Atomic unsigned malloc_failures;
_Static_assert(ATOMIC_INT_LOCK_FREE == 2,"native bookkeeping requires lock-free int atomics");
void vApplicationMallocFailedHook(void){
 /* One native owner allocates during the window. No allocation, delay or
  * printing from the failure hook, which must return. */
 unsigned count=atomic_load(&malloc_failures);
 if(count<1000)atomic_fetch_add(&malloc_failures,1);
}
static void owner(void *p){
 (void)p;
 size_t before=xPortGetFreeHeapSize(),min_before=xPortGetMinimumEverFreeHeapSize();
 QueueHandle_t queue=USE_STATIC?xQueueCreateStatic(DEPTH,sizeof(Reading),queue_storage,&queue_control):xQueueCreate(DEPTH,sizeof(Reading));
 configASSERT(queue);
 size_t created=xPortGetFreeHeapSize(),created_min=xPortGetMinimumEverFreeHeapSize();
 if(USE_STATIC)configASSERT(created==before);else configASSERT(created<before);
 for(unsigned i=1;i<=3;i++){Reading r={i,100+i};configASSERT(xQueueSend(queue,&r,0)==pdPASS);}
 unsigned received=0;
 for(unsigned i=1;i<=3;i++){Reading r;configASSERT(xQueueReceive(queue,&r,0)==pdPASS&&r.sequence==i&&r.value==100+i);received++;}
 configASSERT(uxQueueMessagesWaiting(queue)==0);vQueueDelete(queue);queue=NULL;
 configASSERT(xPortGetFreeHeapSize()==before&&xPortGetMinimumEverFreeHeapSize()<=created_min&&created_min<=min_before&&received==3);
 /* Host heap is not emulated heap size. Six bounded 64KiB requests
    exceed the configured host 256KiB RTOS pool, not total host RAM. */
 void *owned[6]={0};unsigned n=0,failed=0,initial_hook=atomic_load(&malloc_failures);
 size_t previous=before;
 for(unsigned i=0;i<6;i++){
  void *block=pvPortMalloc(65536);
  size_t now=xPortGetFreeHeapSize();
  if(!block){failed=1;configASSERT(now==previous);break;}
  configASSERT(now<previous);previous=now;owned[n++]=block;
  volatile uint8_t *bytes=block;bytes[0]=17;bytes[65535]=19;
  configASSERT(bytes[0]+bytes[65535]==36);
 }
 configASSERT(failed&&n>0&&n<6&&atomic_load(&malloc_failures)==initial_hook+1);
 HeapStats_t observed;vPortGetHeapStats(&observed);
 configASSERT(observed.xAvailableHeapSpaceInBytes==xPortGetFreeHeapSize()&&observed.xSizeOfLargestFreeBlockInBytes<=observed.xAvailableHeapSpaceInBytes);
 size_t low=xPortGetMinimumEverFreeHeapSize();
 for(unsigned i=0;i<n;i++){configASSERT(owned[i]);vPortFree(owned[i]);owned[i]=NULL;}
 configASSERT(xPortGetFreeHeapSize()==before&&xPortGetMinimumEverFreeHeapSize()<=low);
 void *recovery=pvPortMalloc(1024);configASSERT(recovery);vPortFree(recovery);recovery=NULL;
 configASSERT(xPortGetFreeHeapSize()==before&&atomic_load(&malloc_failures)==initial_hook+1);
 printf("PASS: native memory static=%u depth=%u; copied queue/delete, heap delta/restore, bounded NULL/hook/recovery, low-water and actual heap stats\n",(unsigned)USE_STATIC,(unsigned)DEPTH);
 fflush(stdout);exit(0);
}
int main(void){
 configASSERT(configTOTAL_HEAP_SIZE==256*1024);
 configASSERT(xTaskCreate(owner,"owner",2048,NULL,3,NULL)==pdPASS);
 vTaskStartScheduler();return 1;
}
