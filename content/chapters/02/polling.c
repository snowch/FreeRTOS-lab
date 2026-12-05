#include <stdio.h>
#include "lab_model.h"

#define SENSOR_WAIT_STEPS 5
#define BUTTON_AT 1
#define HORIZON_SLOTS 10

static unsigned slot, pending, observed, observed_at, pending_at, conversion_done_at;

/* Scenario clock: advance logical time and latch the synthetic input.
   This runs in the model, not on an interrupt controller. */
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

static void read_sensor(void)
{
    lab_event(50, 1, slot, SENSOR_WAIT_STEPS);
    advance(SENSOR_WAIT_STEPS); /* Blocking wait: no application poll. */
    conversion_done_at = slot;
    lab_event(51, 1, slot, 0);
}

static void poll_button(void)
{
    lab_event(54, 2, slot, 0); /* Poll costs zero logical slots here. */
    if (pending && !observed) {
        observed = 1;
        observed_at = slot;
        lab_event(53, 2, slot, 0);
    }
}

int main(void)
{
    LAB_ASSERT(SENSOR_WAIT_STEPS > 0 && SENSOR_WAIT_STEPS < HORIZON_SLOTS);
    LAB_ASSERT(BUTTON_AT > 0 && BUTTON_AT < HORIZON_SLOTS);
    unsigned conversion_started = 0;
    /* A bounded superloop: one conversion request in this scenario. */
    while (slot < HORIZON_SLOTS) {
        if (!conversion_started) {
            read_sensor();
            conversion_started = 1;
        }
        poll_button();
        advance(1);
    }
    LAB_ASSERT(observed);
    puts("Concept model (logical slots, not kernel ticks)");
    printf("Conversion completed at slot %u\n", conversion_done_at);
    printf("Button pending at slot %u, observed at slot %u\n",
           pending_at, observed_at);
    printf("Button observation delay: %u slots\n", observed_at - pending_at);
    lab_event(100, observed, observed_at - BUTTON_AT, slot);
    return 0;
}
