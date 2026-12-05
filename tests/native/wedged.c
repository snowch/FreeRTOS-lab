/* Regression fixture for the host watchdog, not a FreeRTOS lesson.
 * POSIX port critical sections mask signals including SIGTERM.
 * Enter a permanent critical section and let the watchdog terminate us.
 */
#include "FreeRTOS.h"
#include "task.h"
#include <unistd.h>
#include <stdlib.h>

static void wedged(void *unused)
{
    (void) unused;
    taskENTER_CRITICAL();
    const char marker[] = "WEDGED: entered critical section\n";
    configASSERT(write(STDOUT_FILENO, marker, sizeof marker - 1) == sizeof marker - 1);
    for (;;) {}
}

int main(void)
{
    configASSERT(xTaskCreate(wedged, "wedged", 4096, NULL, 1, NULL) == pdPASS);
    vTaskStartScheduler();
    return EXIT_FAILURE;
}
