#include <stdio.h>
#include "lab_model.h"

#define HIGH_PERIOD 5
#define HIGH_DEMAND 2
#define HIGH_DEADLINE 5
#define HIGH_JITTER 1
#define LOW_PERIOD 8
#define LOW_DEMAND 2
#define LOW_DEADLINE 7
#define LOW_JITTER 1
#define LOW_BLOCKING 1

static unsigned ceil_div(unsigned numerator, unsigned denominator)
{
    return numerator / denominator + (numerator % denominator != 0);
}

static const char *task_name(unsigned task)
{
    return task == 1 ? "H" : "L";
}

static unsigned report_result(unsigned task, unsigned response,
                              unsigned jitter, unsigned deadline, unsigned pass)
{
    unsigned nominal = response + jitter;
    printf("%s test: actual-release candidate %u; nominal allowance %u; deadline %u; %s\n",
        task_name(task), response, nominal, deadline,
        pass ? "passes under assumptions" : "cannot certify");
    lab_event(282, task, response, nominal);
    lab_event(283, task, deadline, pass);
    return pass;
}

/* R starts at C+B. The higher-priority arrival count is a conservative
   allowance from bounded release jitter, not an observed schedule. */
static unsigned response_test(unsigned task, unsigned demand, unsigned blocking,
                              unsigned own_jitter, unsigned deadline)
{
    unsigned candidate = demand + blocking;
    for (unsigned step = 0; step < 32; ++step) {
        if (candidate + own_jitter > deadline)
            return report_result(task, candidate, own_jitter, deadline, 0);

        unsigned arrivals = task == 2 ? ceil_div(candidate + HIGH_JITTER, HIGH_PERIOD) : 0;
        unsigned next = demand + blocking + arrivals * HIGH_DEMAND;
        printf("%s candidate %u; higher-priority job allowance %u; next %u\n",
            task_name(task), candidate, arrivals, next);
        lab_event(280, task, candidate, arrivals);
        lab_event(281, task, next, 0);
        if (next == candidate)
            return report_result(task, candidate, own_jitter, deadline, 1);

        LAB_ASSERT(next > candidate);
        candidate = next;
    }
    LAB_ASSERT(0);
    return 0;
}

int main(void)
{
    if (HIGH_PERIOD < 2 || HIGH_PERIOD > 6 || LOW_PERIOD < 7 || LOW_PERIOD > 10 ||
        HIGH_DEMAND < 1 || HIGH_DEMAND > HIGH_PERIOD ||
        LOW_DEMAND < 1 || LOW_DEMAND > LOW_PERIOD ||
        HIGH_DEADLINE < 1 || HIGH_DEADLINE > HIGH_PERIOD ||
        LOW_DEADLINE < 1 || LOW_DEADLINE > LOW_PERIOD ||
        HIGH_JITTER < 0 || HIGH_JITTER >= HIGH_PERIOD ||
        LOW_JITTER < 0 || LOW_JITTER >= LOW_PERIOD ||
        LOW_BLOCKING < 0 || LOW_BLOCKING > LOW_PERIOD) {
        puts("Invalid bounded model inputs");
        return 1;
    }

    puts("Concept model: logical response bounds, no kernel or schedule");
    printf("H: T %u, C %u, D %u, J %u, B 0\n",
        (unsigned)HIGH_PERIOD, (unsigned)HIGH_DEMAND, (unsigned)HIGH_DEADLINE,
        (unsigned)HIGH_JITTER);
    printf("L: T %u, C %u, D %u, J %u, B %u\n",
        (unsigned)LOW_PERIOD, (unsigned)LOW_DEMAND, (unsigned)LOW_DEADLINE,
        (unsigned)LOW_JITTER, (unsigned)LOW_BLOCKING);
    lab_event(277, 1, HIGH_PERIOD, HIGH_DEMAND);
    lab_event(278, 1, HIGH_DEADLINE, HIGH_JITTER);
    lab_event(277, 2, LOW_PERIOD, LOW_DEMAND);
    lab_event(278, 2, LOW_DEADLINE, LOW_JITTER);
    lab_event(279, 2, LOW_BLOCKING, 0);

    unsigned high_pass = response_test(1, HIGH_DEMAND, 0, HIGH_JITTER, HIGH_DEADLINE);
    /* A valid L calculation alone cannot establish the whole task set. */
    unsigned low_pass = response_test(2, LOW_DEMAND, LOW_BLOCKING,
                                      LOW_JITTER, LOW_DEADLINE);
    printf("Workload test: %s\n",
        high_pass && low_pass ? "both task tests pass" : "cannot certify both tasks");
    puts("A failed test is not an observed missed job; no schedule was run.");
    lab_event(284, 0, high_pass, low_pass);
    lab_event(100, high_pass, low_pass, 0);
    return 0;
}
