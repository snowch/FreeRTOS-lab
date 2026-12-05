/* Independent execution-mode probe: explicit C model, no kernel APIs. */
#include "lab_model.h"

#define WAIT_SLOTS 3

int main(void)
{
    LAB_ASSERT(WAIT_SLOTS > 1 && WAIT_SLOTS < 16);
    unsigned slot = 0;
    lab_event(50, 1, slot, WAIT_SLOTS);
    for (; slot < WAIT_SLOTS; ++slot) {
        lab_event(54, 1, slot, 1);
        if (slot == 1) lab_event(52, 1, slot, 0);
    }
    lab_event(51, 1, slot, 0);
    lab_event(53, 1, slot, 0);
    lab_event(100, 1, WAIT_SLOTS, slot);
    return 0;
}
