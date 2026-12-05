#include <stdio.h>
#include "lab_model.h"

/* 0: release separated A and C; 1: release adjacent B and C */
#define FREE_PATTERN 0
#define REQUEST_SLOTS 3
#define SLOT_COUNT 8

enum { EMPTY, A, B, C, D, E };
static unsigned slots[SLOT_COUNT];

/* An original logical-slot model, not an allocator or kernel heap map. */
static void release_group(unsigned group)
{
    for (unsigned i = 0; i < SLOT_COUNT; ++i)
        if (slots[i] == group) slots[i] = EMPTY;
}

static unsigned first_fit(unsigned needed)
{
    unsigned run = 0;
    for (unsigned i = 0; i < SLOT_COUNT; ++i) {
        if (slots[i] == EMPTY) ++run;
        else run = 0;
        if (run == needed) return i + 1 - needed;
    }
    return SLOT_COUNT;                   /* No adequate contiguous run. */
}

static unsigned show_layout(unsigned phase, const char *label)
{
    char layout[SLOT_COUNT + 1];
    unsigned total = 0, run = 0, largest = 0;
    for (unsigned i = 0; i < SLOT_COUNT; ++i) {
        LAB_ASSERT(slots[i] <= E);
        layout[i] = slots[i] == EMPTY ? '.' : (char)('A' + slots[i] - A);
        lab_event(248, phase, i, slots[i]);
        if (slots[i] == EMPTY) {
            ++total;
            ++run;
            if (run > largest) largest = run;
        } else run = 0;
    }
    layout[SLOT_COUNT] = '\0';
    printf("%s: %s; free slots %u; largest contiguous run %u\n",
        label, layout, total, largest);
    lab_event(249, phase, total, largest);
    return total;
}

int main(void)
{
    LAB_ASSERT(FREE_PATTERN == 0 || FREE_PATTERN == 1);
    LAB_ASSERT(REQUEST_SLOTS >= 1 && REQUEST_SLOTS <= SLOT_COUNT);
    LAB_ASSERT(SLOT_COUNT == 8);
    lab_event(247, FREE_PATTERN, REQUEST_SLOTS, SLOT_COUNT);

    puts("Concept model: eight logical slots, no FreeRTOS heap");
    for (unsigned i = 0; i < SLOT_COUNT; ++i)
        slots[i] = 1 + i / 2;           /* A,A,B,B,C,C,D,D */
    show_layout(0, "Initial groups");
    release_group(FREE_PATTERN == 0 ? A : B);
    release_group(C);
    show_layout(1, "After releases");

    unsigned start = first_fit(REQUEST_SLOTS);
    unsigned success = start != SLOT_COUNT;
    if (success) {
        LAB_ASSERT(start + REQUEST_SLOTS <= SLOT_COUNT);
        for (unsigned i = start; i < start + REQUEST_SLOTS; ++i) {
            LAB_ASSERT(slots[i] == EMPTY);
            slots[i] = E;
        }
        printf("Request %u slots: placed E at slot %u (zero-based)\n",
            (unsigned)REQUEST_SLOTS, start);
    } else {
        printf("Request %u slots: no contiguous run; not placed\n",
            (unsigned)REQUEST_SLOTS);
    }
    lab_event(250, REQUEST_SLOTS, success, start);
    unsigned remaining = show_layout(2, "After request");
    lab_event(100, success, remaining, 3);
    return 0;
}
