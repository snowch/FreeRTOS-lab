#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include "semphr.h"

#define SENSOR_VALUE 731
static QueueHandle_t mailbox;
static SemaphoreHandle_t mutex;
static TaskHandle_t middle_handle, high_handle;
static const int high_canary=42;
static unsigned events[12];
static unsigned count;
/* Atomic guest-to-host record helper, implemented in visible support.c. */
extern void lab_event(unsigned kind, unsigned task, unsigned a, unsigned b);
#define event lab_event
static void record(unsigned value) {
  taskENTER_CRITICAL();
  configASSERT(count < sizeof events / sizeof events[0]);
  events[count++] = value;
  event(10,0,value,xTaskGetTickCount());
  taskEXIT_CRITICAL();
}
static void park(void) {
  for (;;) vTaskDelay(portMAX_DELAY);
}
static void high(void *parameter) {
  int received=-1;
  volatile int persistent=*(const int *)parameter;
  record(1);
  configASSERT(xQueueReceive(mailbox,&received,portMAX_DELAY)==pdPASS);
  configASSERT(received==SENSOR_VALUE && persistent==42);
  record(3);
  configASSERT(xSemaphoreTake(mutex,portMAX_DELAY)==pdPASS);
  record(5);
  configASSERT(xSemaphoreGive(mutex)==pdPASS);
  TickType_t before=xTaskGetTickCount();
  vTaskDelay(3);
  configASSERT(xTaskGetTickCount()-before>=3);
  configASSERT(received==SENSOR_VALUE && persistent==42);
  configASSERT(ulTaskNotifyTake(pdTRUE,portMAX_DELAY)==1);
  record(8);
  const unsigned expected[]={1,2,3,4,5,6,7,8};
  configASSERT(count==8);
  for(unsigned i=0;i<count;i++)configASSERT(events[i]==expected[i]);
  taskENTER_CRITICAL();
  unsigned horizon=xTaskGetTickCount();
  lab_trace_seal(horizon);
  taskEXIT_CRITICAL();
  printf("queue value: %d\nretained local: %d\ncheckpoint order:",received,persistent);
  for(unsigned i=0;i<count;i++)printf(" %u",events[i]);
  printf("\ncaptured through tick %u\n",horizon);
  event(100,received,persistent,horizon);
  /* The capture stops on marker 100. If it continues, this task parks. */
  park();
}
static void middle(void *unused) {
  configASSERT(ulTaskNotifyTake(pdTRUE,portMAX_DELAY)==1);
  record(6);
  park();
}
static void low(void *parameter) {
  int reading=*(const int *)parameter;
  volatile int persistent=reading^0x5a5a;
  configASSERT(xSemaphoreTake(mutex,0)==pdPASS);
  record(2);
  configASSERT(xQueueSend(mailbox,&reading,0)==pdPASS);
  configASSERT(uxTaskPriorityGet(NULL)==3);
  xTaskNotifyGive(middle_handle);
  record(4);
  configASSERT(xSemaphoreGive(mutex)==pdPASS);
  configASSERT(uxTaskPriorityGet(NULL)==1);
  configASSERT(reading==SENSOR_VALUE && persistent==(SENSOR_VALUE^0x5a5a));
  record(7);
  xTaskNotifyGive(high_handle);
  park();
}
int main(void) {
  static int sensor_value=SENSOR_VALUE;
  mailbox=xQueueCreate(1,sizeof(int));
  mutex=xSemaphoreCreateMutex();
  SemaphoreHandle_t slots=xSemaphoreCreateCounting(2,0);
  configASSERT(mailbox&&mutex&&slots);
  configASSERT(xSemaphoreTake(slots,0)==pdFAIL);
  configASSERT(xSemaphoreGive(slots)==pdPASS);
  configASSERT(xSemaphoreTake(slots,0)==pdPASS);
  configASSERT(xTaskCreate(low,"low",256,&sensor_value,1,0)==pdPASS);
  configASSERT(xTaskCreate(middle,"middle",256,0,2,&middle_handle)==pdPASS);
  configASSERT(xTaskCreate(high,"high",256,(void *)&high_canary,3,&high_handle)==pdPASS);
  vTaskStartScheduler();
  return 0;
}
void vApplicationTickHook(void){ }
