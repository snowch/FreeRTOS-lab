#include <stdio.h>
#include "lab_model.h"

#define A_PRIORITY 2
#define B_PRIORITY 2
#define H_PRIORITY 3
#define DECISIONS 6

/* Model tags: Idle=0, A=1, B=2, H=3. Three readiness bits use the
   same fixed A,B,H order. A scan cursor identifies a starting index. */
static const unsigned priority[3] = { A_PRIORITY, B_PRIORITY, H_PRIORITY };
static const char *name[4] = { "Idle", "A", "B", "H" };
static unsigned cursor[4];
static unsigned ready_mask[DECISIONS], selected[DECISIONS];
static unsigned selected_priority[DECISIONS], next_scan[DECISIONS];

static unsigned choose(unsigned ready, unsigned *chosen_priority)
{
    /* Highest nonempty priority bucket first. Within this bucket, visit
       A,B,H in cyclic order, starting at its own scan cursor. */
    for (unsigned p = 3; p > 0; --p) {
        for (unsigned offset = 0; offset < 3; ++offset) {
            unsigned i = (cursor[p] + offset) % 3;
            if ((ready & (1U << i)) && priority[i] == p) {
                cursor[p] = (i + 1) % 3;
                *chosen_priority = p;
                return i + 1;
            }
        }
    }
    *chosen_priority = 0;
    return 0;
}

static void print_bucket(unsigned ready, unsigned p)
{
    printf(" p%u:", p);
    unsigned count = 0;
    for (unsigned i = 0; i < 3; ++i) {
        if ((ready & (1U << i)) && priority[i] == p) {
            printf(" %s", name[i + 1]);
            ++count;
        }
    }
    if (count == 0) printf(" empty");
}

int main(void)
{
    LAB_ASSERT(A_PRIORITY >= 1 && A_PRIORITY <= 3);
    LAB_ASSERT(B_PRIORITY >= 1 && B_PRIORITY <= 3);
    LAB_ASSERT(H_PRIORITY >= 1 && H_PRIORITY <= 3);
    LAB_ASSERT(DECISIONS == 6);
    unsigned ready = 0;
    unsigned packed = priority[0] | (priority[1] << 4) | (priority[2] << 8);
    for (unsigned d = 0; d < DECISIONS; ++d) {
        /* Explicit readiness script; these changes are not kernel calls. */
        if (d == 0) ready = 1U | 2U;       /* A and B ready */
        if (d == 2) ready |= 4U;           /* H becomes ready */
        if (d == 3) ready &= ~(1U | 4U);   /* A and H leave */
        if (d == 4) ready |= 1U;           /* A becomes ready again */
        if (d == 5) ready &= ~(1U | 2U);   /* No workers ready */
        ready_mask[d] = ready;
        lab_event(79, d, ready, packed);
        selected[d] = choose(ready, &selected_priority[d]);
        next_scan[d] = selected[d] ? cursor[selected_priority[d]] + 1 : 0;
        lab_event(80, d, selected[d], selected_priority[d]);
        lab_event(81, d, selected_priority[d], next_scan[d]);
    }

    puts("Concept model (logical decisions, not kernel ticks)");
    printf("Priorities: A %u, B %u, H %u\n", priority[0], priority[1], priority[2]);
    for (unsigned d = 0; d < DECISIONS; ++d) {
        printf("Decision %u ready buckets:", d);
        for (unsigned p = 3; p > 0; --p) print_bucket(ready_mask[d], p);
        puts("");
        printf("Decision %u selected: %s p%u; ", d, name[selected[d]], selected_priority[d]);
        if (selected[d]) printf("next scan starts %s\n", name[next_scan[d]]);
        else puts("no worker ready");
    }
    lab_event(100, DECISIONS, 0, DECISIONS - 1);
    return 0;
}
