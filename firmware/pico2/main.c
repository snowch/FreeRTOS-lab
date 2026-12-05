#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include "pico/stdlib.h"
#include "hardware/clocks.h"
#include "pico/binary_info.h"
#include <stdio.h>

static QueueHandle_t readings;
/* CMake changes this only for the separate compile-only edit variant. */
#ifndef LAB_INITIAL_READING
#define LAB_INITIAL_READING 37u
#endif
static const uint32_t first_reading = LAB_INITIAL_READING;
volatile unsigned lab_assert_line;

bi_decl(bi_1pin_with_name(PICO_DEFAULT_LED_PIN, "On-board status LED"));
bi_decl(bi_program_description("FreeRTOS Lab Pico 2 build candidate"));

unsigned lab_system_clock_hz(void)
{
    return clock_get_hz(clk_sys);
}

void lab_assert_failed(unsigned line)
{
    lab_assert_line = line;
    __asm volatile("cpsid i" ::: "memory");
    for (;;) tight_loop_contents();
}

static void producer(void *parameter)
{
    uint32_t reading = *(const uint32_t *)parameter;
    TickType_t last = xTaskGetTickCount();
    for (;;) {
        configASSERT(xQueueSend(readings, &reading, portMAX_DELAY) == pdPASS);
        reading++;
        xTaskDelayUntil(&last, pdMS_TO_TICKS(500));
    }
}

static void consumer(void *parameter)
{
    (void)parameter;
    uint32_t reading;
    bool led = false;
    for (;;) {
        configASSERT(xQueueReceive(readings, &reading, portMAX_DELAY) == pdPASS);
        led = !led;
        gpio_put(PICO_DEFAULT_LED_PIN, led);
        printf("reading=%lu tick=%lu\n", (unsigned long)reading, (unsigned long)xTaskGetTickCount());
    }
}

int main(void)
{
    stdio_init_all();
    gpio_init(PICO_DEFAULT_LED_PIN);
    gpio_set_dir(PICO_DEFAULT_LED_PIN, GPIO_OUT);
    readings = xQueueCreate(2, sizeof(uint32_t));
    configASSERT(readings);
    configASSERT(xTaskCreate(producer, "sensor", 1024, (void *)&first_reading, 2, NULL) == pdPASS);
    configASSERT(xTaskCreate(consumer, "status", 1024, NULL, 3, NULL) == pdPASS);
    vTaskStartScheduler();
    lab_assert_failed(__LINE__);
    return 1;
}
