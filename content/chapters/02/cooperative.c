#include <stdio.h>
#include "lab_model.h"

#define SENSOR_WORK_STEPS 5
#define SENSOR_CHUNK_STEPS 1
#define BUTTON_AT 1
#define HORIZON_SLOTS 10

struct SensorStep { unsigned remaining; };
static struct SensorStep sensor;
static unsigned slot, pending, observed, observed_at, pending_at, conversion_done_at;

/* The model clock keeps moving even while a step holds the dispatcher. */
static void advance(unsigned steps)
{
    for (unsigned i = 0; i < steps; ++i) {
        ++slot;
        if (slot == BUTTON_AT) {
            pending_at = slot;
            pending = 1;
            lab_event(52, 2, slot, 0);
        }
    }
}

static void sensor_step(void)
{
    unsigned chunk = SENSOR_CHUNK_STEPS;
    if (chunk > sensor.remaining)
        chunk = sensor.remaining;
    lab_event(54, 1, slot, chunk);
    advance(chunk); /* This step holds the dispatcher until it returns. */
    sensor.remaining -= chunk;
    if (sensor.remaining == 0) {
        conversion_done_at = slot;
        lab_event(51, 1, slot, 0);
    }
}

static void status_step(void)
{
    lab_event(54, 2, slot, 1);
    observed = 1;
    observed_at = slot;
    lab_event(53, 2, slot, 0);
    advance(1); /* Button handling consumes one model slot. */
}

int main(void)
{
    LAB_ASSERT(SENSOR_WORK_STEPS > 0 && SENSOR_WORK_STEPS < HORIZON_SLOTS - 1);
    LAB_ASSERT(SENSOR_CHUNK_STEPS > 0);
    LAB_ASSERT(BUTTON_AT > 0 && BUTTON_AT < HORIZON_SLOTS - 1);
    sensor.remaining = SENSOR_WORK_STEPS;
    lab_event(50, 1, 0, SENSOR_WORK_STEPS);
    /* A cooperative dispatcher: choose only after the previous step returns.
       An unhandled pending button wins over the next sensor chunk. */
    while (slot < HORIZON_SLOTS) {
        if (pending && !observed)
            status_step();
        else if (sensor.remaining > 0)
            sensor_step();
        else
            advance(1);
    }
    LAB_ASSERT(sensor.remaining == 0 && observed);
    puts("Concept model (logical slots, not kernel ticks)");
    printf("Conversion completed at slot %u\n", conversion_done_at);
    printf("Button pending at slot %u, observed at slot %u\n",
           pending_at, observed_at);
    printf("Button observation delay: %u slots\n", observed_at - pending_at);
    lab_event(100, observed, observed_at - BUTTON_AT, slot);
    return 0;
}
