#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"

static QueueHandle_t queue;
/* Atomic guest-to-host record helper, implemented in visible support.c. */
extern void lab_event(unsigned kind, unsigned task, unsigned a, unsigned b);
#define event lab_event

static void receiver(void *arg) {
  unsigned count=0;
  unsigned value=0;
  for (;;) {
    if (xQueueReceive(queue,&value,portMAX_DELAY)) {
      count++;
      event(2,2,count,value);
      printf("receive %u: %u\n",count,value);
    }
  }
}
static void sender(void *arg) {
  unsigned count=0;
  for (;;) {
    unsigned value=37+count++;
    event(3,1,count,value);
    xQueueSend(queue,&value,0);
    vTaskDelay(2);
  }
}
int main(void) {
  queue=xQueueCreate(1,sizeof(unsigned));
  configASSERT(queue);
  configASSERT(xTaskCreate(receiver,"receiver",256,0,3,0)==pdPASS);
  configASSERT(xTaskCreate(sender,"sender",256,0,2,0)==pdPASS);
  vTaskStartScheduler();
  return 0;
}
void vApplicationTickHook(void){ }
