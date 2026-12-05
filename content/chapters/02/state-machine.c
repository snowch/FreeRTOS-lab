#include <stdio.h>
#include "lab_model.h"

#define SENSOR_WAIT_STEPS 5
#define BUTTON_AT 1
#define HORIZON_SLOTS 10

enum ConversionState { WAITING = 1, DONE = 2 };
static enum ConversionState conversion;
static unsigned pending, observed, observed_at, pending_at, conversion_done_at;

/* Model the input becoming pending independently of polling. */
static void inject_input(unsigned slot)
{
    if (slot == BUTTON_AT) {
        pending_at = slot;
        pending = 1;
        lab_event(52, 2, slot, 0);
    }
}

static void check_sensor(unsigned slot)
{
    if (conversion == WAITING && slot >= SENSOR_WAIT_STEPS) {
        conversion = DONE;
        conversion_done_at = slot;
        lab_event(55, 1, slot, DONE);
        lab_event(51, 1, slot, 0);
    }
}

static void poll_button(unsigned slot)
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
    conversion = WAITING;
    lab_event(50, 1, 0, SENSOR_WAIT_STEPS);
    lab_event(55, 1, 0, WAITING);
    /* Neither check blocks. One model iteration per logical slot. */
    for (unsigned slot = 0; slot < HORIZON_SLOTS; ++slot) {
        inject_input(slot);
        check_sensor(slot);
        poll_button(slot);
    }
    LAB_ASSERT(conversion == DONE && observed);
    puts("Concept model (logical slots, not kernel ticks)");
    printf("Conversion completed at slot %u\n", conversion_done_at);
    printf("Button pending at slot %u, observed at slot %u\n",
           pending_at, observed_at);
    printf("Button observation delay: %u slots\n", observed_at - pending_at);
    lab_event(100, observed, observed_at - BUTTON_AT, HORIZON_SLOTS);
    return 0;
}
