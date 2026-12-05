#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
static TaskHandle_t high_handle;
static volatile unsigned counters[2];
/* Atomic guest-to-host record helper, implemented in visible support.c. */
extern void lab_event(unsigned kind, unsigned task, unsigned a, unsigned b);
#define event lab_event
void vApplicationTickHook(void){
    if(xTaskGetTickCountFromISR()==3){
        BaseType_t woken=pdFALSE;
        extern unsigned lab_read_mcause(void);
        uint32_t cause=lab_read_mcause();
        event(11,0,xTaskGetTickCountFromISR(),cause);
        vTaskNotifyGiveFromISR(high_handle,&woken);
        event(12,0,woken,0);
        /* The RISC-V machine timer handler checks xTaskIncrementTick's return
           to switch. xTaskIncrementTick checks the kernel yield-pending flag
           set by vTaskNotifyGiveFromISR; do not call vTaskSwitchContext twice. */
    }
}
static void busy(void *p){
    unsigned index=(unsigned)p;
    for(;;)counters[index]++;
}
static void high(void *p){
    configASSERT(ulTaskNotifyTake(pdTRUE,portMAX_DELAY)==1);
    configASSERT(xTaskGetTickCount()==3);
    configASSERT(counters[0]>0&&counters[1]>0);
    taskENTER_CRITICAL();
    unsigned first=counters[0], second=counters[1], horizon=xTaskGetTickCount();
    lab_trace_seal(horizon);
    taskEXIT_CRITICAL();
    printf("busy0 iterations: %u\nbusy1 iterations: %u\nhigh task woke at tick %u\n",first,second,horizon);
    event(100,first,second,horizon);
    /* Capture stops at marker 100; otherwise block indefinitely. */
    for(;;)vTaskDelay(portMAX_DELAY);
}
int main(void){
    configASSERT(xTaskCreate(busy,"busy0",256,(void*)0,1,0)==pdPASS);
    configASSERT(xTaskCreate(busy,"busy1",256,(void*)1,1,0)==pdPASS);
    configASSERT(xTaskCreate(high,"high",256,0,3,&high_handle)==pdPASS);
    vTaskStartScheduler();
    return 0;
}
