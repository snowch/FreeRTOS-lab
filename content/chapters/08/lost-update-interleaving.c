#include <stdio.h>
#include "lab_model.h"

#define START_COUNT 0
/* 0 split, 1 indivisible model, 2 private, 3 sequential split */
#define UPDATE_MODE 0

enum { READ = 1, STORE, INDIVISIBLE, PRIVATE_INCREMENT, AGGREGATE };
typedef struct {
    unsigned actor, operation, local, shared;
} Step;

static unsigned shared_count = START_COUNT;
static unsigned local[2];
static Step steps[4];
static unsigned step_count;

static void record(unsigned actor, unsigned operation, unsigned value)
{
    LAB_ASSERT(step_count < 4);
    Step *step = &steps[step_count];
    step->actor = actor;
    step->operation = operation;
    step->local = value;
    step->shared = shared_count;
    ++step_count;
    /* The index is the order of a logical operation, not a clock tick. */
    unsigned id = actor * 10 + operation;
    lab_event(91, id, step_count, shared_count);
    lab_event(92, id, step_count, value);
}

static void read_count(unsigned actor)
{
    local[actor - 1] = shared_count;
    record(actor, READ, local[actor - 1]);
}

static void store_increment(unsigned actor)
{
    shared_count = local[actor - 1] + 1;
    record(actor, STORE, local[actor - 1]);
}

static void indivisible_increment(unsigned actor)
{
    /* One logical model action. This function is NOT a real atomic primitive. */
    local[actor - 1] = shared_count + 1;
    shared_count = local[actor - 1];
    record(actor, INDIVISIBLE, local[actor - 1]);
}

static void private_increment(unsigned actor)
{
    ++local[actor - 1];
    record(actor, PRIVATE_INCREMENT, local[actor - 1]);
}

static const char *operation_name(unsigned operation)
{
    switch (operation) {
    case READ: return "read";
    case STORE: return "store";
    case INDIVISIBLE: return "indivisible model increment";
    case PRIVATE_INCREMENT: return "private increment";
    default: return "aggregate";
    }
}

int main(void)
{
    LAB_ASSERT(START_COUNT >= 0 && START_COUNT <= 1000);
    LAB_ASSERT(UPDATE_MODE >= 0 && UPDATE_MODE <= 3);
    lab_event(93, 0, START_COUNT, UPDATE_MODE);

    if (UPDATE_MODE == 0) {
        read_count(1);
        read_count(2);
        store_increment(1);
        store_increment(2);
    } else if (UPDATE_MODE == 1) {
        indivisible_increment(1);
        indivisible_increment(2);
    } else if (UPDATE_MODE == 2) {
        /* Private subtotals, then a distinct aggregation action. */
        private_increment(1);
        private_increment(2);
        unsigned sum = local[0] + local[1];
        shared_count = START_COUNT + sum;
        record(0, AGGREGATE, sum);
    } else {
        read_count(1);
        store_increment(1);
        read_count(2);
        store_increment(2);
    }

    puts("Concept model (logical operations, not kernel ticks)");
    printf("Initial count: %u; mode %u\n", (unsigned)START_COUNT, (unsigned)UPDATE_MODE);
    for (unsigned i = 0; i < step_count; ++i) {
        const Step *step = &steps[i];
        const char *name = step->actor == 1 ? "A" : step->actor == 2 ? "B" : "Aggregator";
        printf("Step %u: %s %s; ", i + 1, name, operation_name(step->operation));
        printf("local %u; shared %u\n", step->local, step->shared);
    }
    printf("Intended increments: 2; observed increase: %u\n", shared_count - START_COUNT);
    printf("Final count: %u\n", shared_count);
    lab_event(100, step_count, shared_count, step_count);
    return 0;
}
