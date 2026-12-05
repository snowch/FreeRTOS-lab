/* Standalone native oracle for the authored wrap-safe elapsed demonstration.
 * No kernel, no emulator: use an unbounded monotonic reference index. */
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>

static unsigned rows[32][4], count;
void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b)
{
    assert(count < sizeof rows / sizeof rows[0]);
    rows[count][0] = kind; rows[count][1] = id;
    rows[count][2] = a; rows[count][3] = b;
    count++;
}
void lab_assert(unsigned line) { fprintf(stderr, "Model assertion at %u\n", line); exit(2); }
extern int model_main(void);
int main(int argc, char **argv)
{
    assert(argc == 3);
    const unsigned start = (unsigned)strtoul(argv[1], NULL, 10);
    const unsigned wait = (unsigned)strtoul(argv[2], NULL, 10);
    const unsigned target = (start + wait) % 256;
    unsigned naive_first = 13;
    assert(model_main() == 0);
    assert(count == 14);
    for (unsigned slot = 0; slot <= 12; ++slot) {
        unsigned counter = (start + slot) % 256;
        unsigned naive = counter >= target;
        unsigned safe = slot >= wait; /* independent of counter wrapping */
        if (naive && naive_first == 13) naive_first = slot;
        assert(rows[slot][0] == 73 && rows[slot][1] == (naive | (safe << 1)));
        assert(rows[slot][2] == slot && rows[slot][3] == counter);
    }
    assert(rows[13][0] == 100 && rows[13][1] == naive_first);
    assert(rows[13][2] == wait && rows[13][3] == 12);
    printf("PASS: native wrap reference start=%u wait=%u target=%u naive=%u safe=%u\n",
           start, wait, target, naive_first, wait);
    return 0;
}
