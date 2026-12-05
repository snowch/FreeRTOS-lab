/* Independent native POSIX-port actual kernel order/API check.
 * Host tick values intentionally do not serve as RV32/board evidence. */
#include <stdio.h>
#include <stdatomic.h>
#include <stdlib.h>
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"
#ifndef HOLD
#define HOLD 40
#endif
#ifndef LIMIT
#define LIMIT 1000000
#endif
static SemaphoreHandle_t lock;
static TaskHandle_t low_task,high_task;
static TickType_t origin;
static atomic_uint took,giving,got,high_done,low_done;
static TickType_t request,entered,release_seen,work_start,work_end;
static unsigned work_reached,iterations;
static void at(TickType_t offset){
    TickType_t now=xTaskGetTickCount();
    if(now<origin+offset)vTaskDelay(origin+offset-now);
}
static void park(void){for(;;)vTaskDelay(portMAX_DELAY);}
static void low(void *p){
    (void)p;configASSERT(xSemaphoreTake(lock,0)==pdPASS);
    atomic_store(&took,1);at(HOLD);
    release_seen=xTaskGetTickCount();atomic_store(&giving,1);
    configASSERT(xSemaphoreGive(lock)==pdPASS);
    atomic_store(&low_done,1);park();
}
static void high(void *p){
    (void)p;at(5);configASSERT(atomic_load(&took));
    request=xTaskGetTickCount();
    configASSERT(xSemaphoreTake(lock,120)==pdPASS);
    entered=xTaskGetTickCount();configASSERT(atomic_load(&giving));
    atomic_store(&got,1);configASSERT(xSemaphoreGive(lock)==pdPASS);
    work_start=xTaskGetTickCount();
    while(iterations<LIMIT){
        if(xTaskGetTickCount()>=work_start+1){work_reached=1;break;}
        iterations++;
    }
    work_end=xTaskGetTickCount();
    atomic_store(&high_done,1);park();
}
static void report(void *p){
    (void)p;origin=xTaskGetTickCount();at(15);
    configASSERT(atomic_load(&took)&&!atomic_load(&giving));
    configASSERT(eTaskGetState(low_task)==eBlocked&&eTaskGetState(high_task)==eBlocked);
    configASSERT(uxTaskBasePriorityGet(low_task)==1&&uxTaskPriorityGet(low_task)==3);
    at(HOLD+40);configASSERT(atomic_load(&low_done)&&atomic_load(&high_done)&&atomic_load(&got));
    configASSERT(request<=release_seen&&release_seen<=entered&&entered<=work_start&&work_start<=work_end);
    configASSERT(uxTaskPriorityGet(low_task)==1);
    configASSERT(eTaskGetState(low_task)==eBlocked&&eTaskGetState(high_task)==eBlocked);
    configASSERT(xSemaphoreTake(lock,0)==pdPASS&&xSemaphoreGive(lock)==pdPASS);
    configASSERT((work_reached&&work_end>=work_start+1&&iterations<LIMIT)||
                 (!work_reached&&iterations==LIMIT));
    printf("PASS native checked mutex owner/block/release/return, sampled inheritance/restoration, bounded work status HOLD=%u LIMIT=%u reached=%u\n",(unsigned)HOLD,(unsigned)LIMIT,work_reached);
    fflush(stdout);exit(0);
}
int main(void){
    lock=xSemaphoreCreateMutex();configASSERT(lock);
    configASSERT(xTaskCreate(low,"lo",2048,NULL,1,&low_task)==pdPASS);
    configASSERT(xTaskCreate(high,"hi",2048,NULL,3,&high_task)==pdPASS);
    configASSERT(xTaskCreate(report,"rep",2048,NULL,4,NULL)==pdPASS);
    vTaskStartScheduler();return 1;
}
