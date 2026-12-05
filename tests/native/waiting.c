/* Lower priority can execute while the high task blocks, not while the high
 * task remains continuously ready. Compare host API effects, not timing. */
#include "FreeRTOS.h"
#include "task.h"
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#ifndef USE_BUSY_WAIT
#define USE_BUSY_WAIT 0
#endif
static atomic_uint status_ran;

static void lower_status(void *unused) {
    (void)unused;
    atomic_store(&status_ran,1);
    for(;;)vTaskDelay(1);
}

static void higher_sensor(void *unused) {
    (void)unused;
    configASSERT(atomic_load(&status_ran)==0);
    TickType_t start=xTaskGetTickCount();
    if(USE_BUSY_WAIT) {
        while(xTaskGetTickCount()-start<5) {}
    } else {
        vTaskDelay(5);
    }
    configASSERT(xTaskGetTickCount()-start>=5);
    configASSERT(atomic_load(&status_ran)==(USE_BUSY_WAIT?0u:1u));
    vTaskDelay(3);
    configASSERT(atomic_load(&status_ran)==1);
    printf("PASS: waiting busy=%d; lower progress during wait=%d; lower resumes after high blocks\n",
        USE_BUSY_WAIT,1-USE_BUSY_WAIT);
    fflush(stdout);
    exit(EXIT_SUCCESS);
}

int main(void) {
    configASSERT(xTaskCreate(lower_status,"status",4096,NULL,2,NULL)==pdPASS);
    configASSERT(xTaskCreate(higher_sensor,"sensor",4096,NULL,3,NULL)==pdPASS);
    vTaskStartScheduler();
    return EXIT_FAILURE;
}
