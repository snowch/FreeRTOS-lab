#include <stdio.h>
#include <stdint.h>
#include "lab_model.h"

#define START_COUNTER 250
#define WAIT_STEPS 8
#define HORIZON_SLOTS 12

static unsigned counters[HORIZON_SLOTS + 1];
static unsigned elapsed_steps[HORIZON_SLOTS + 1];
static unsigned flags[HORIZON_SLOTS + 1];

int main(void)
{
    LAB_ASSERT(START_COUNTER >= 0 && START_COUNTER <= 255);
    LAB_ASSERT(HORIZON_SLOTS >= 1 && HORIZON_SLOTS < 256);
    LAB_ASSERT(WAIT_STEPS >= 1 && WAIT_STEPS <= HORIZON_SLOTS);
    uint8_t start = START_COUNTER;
    uint8_t now = start;
    uint8_t target = (uint8_t)(start + WAIT_STEPS);
    unsigned first_naive = HORIZON_SLOTS + 1;
    unsigned first_safe = HORIZON_SLOTS + 1;

    for (unsigned slot = 0; slot <= HORIZON_SLOTS; ++slot) {
        /* uint8_t operands undergo integer promotion before subtraction;
           casting the result back applies arithmetic modulo 256. */
        uint8_t elapsed = (uint8_t)(now - start);
        unsigned naive = now >= target;
        unsigned safe = elapsed >= WAIT_STEPS;
        counters[slot] = now;
        elapsed_steps[slot] = elapsed;
        flags[slot] = naive | (safe << 1);
        if (naive && first_naive > HORIZON_SLOTS)
            first_naive = slot;
        if (safe && first_safe > HORIZON_SLOTS)
            first_safe = slot;
        lab_event(73, flags[slot], slot, now);
        now = (uint8_t)(now + 1);
    }
    LAB_ASSERT(first_naive <= HORIZON_SLOTS && first_safe <= HORIZON_SLOTS);

    puts("Concept model (logical slots, not kernel ticks)");
    printf("Start counter: %u; wait: %u slots; target: %u\n",
           (unsigned)start, (unsigned)WAIT_STEPS, (unsigned)target);
    for (unsigned slot = 0; slot <= HORIZON_SLOTS; ++slot)
        printf("Slot %u: counter %u, modular elapsed %u, naive %u, safe %u\n",
               slot, counters[slot], elapsed_steps[slot], flags[slot] & 1,
               flags[slot] >> 1);
    printf("First naive true: slot %u; first safe true: slot %u\n", first_naive, first_safe);
    lab_event(100, first_naive, first_safe, HORIZON_SLOTS);
    return 0;
}
