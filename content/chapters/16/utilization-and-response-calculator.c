#include <stdio.h>
#include "lab_model.h"

#define HIGH_PERIOD 5
#define HIGH_DEMAND 2
#define HIGH_DEADLINE 5
#define LOW_PERIOD 7
#define LOW_DEMAND 4
#define LOW_DEADLINE 7
#define HORIZON 35
#define MAX_HORIZON 60

/* Model only: exactly one unit of work per selected logical slot. */
typedef struct {
    unsigned task, release, due, demand, remaining, completion;
} Job;

static Job jobs[2 * MAX_HORIZON];
static unsigned job_count;
static char schedule[MAX_HORIZON + 1];

static const char *task_name(unsigned task)
{
    return task == 1 ? "H" : "L";
}

static unsigned ceil_div(unsigned numerator, unsigned denominator)
{
    return numerator / denominator + (numerator % denominator != 0);
}

/* Fixed priorities: H has the shorter period. Stop on first exceedance,
   or on a stable recurrence at or below the relative deadline. */
static unsigned response_test(unsigned task, unsigned demand, unsigned deadline)
{
    unsigned candidate = demand;
    for (unsigned i = 0; i < MAX_HORIZON; ++i) {
        if (candidate > deadline) {
            printf("%s test: candidate %u exceeds due interval %u; cannot certify\n",
                task_name(task), candidate, deadline);
            lab_event(268, task, candidate, 0);
            return 0;
        }
        unsigned arrivals = task == 2 ? ceil_div(candidate, HIGH_PERIOD) : 0;
        unsigned next = demand + arrivals * HIGH_DEMAND;
        printf("%s candidate %u; higher-priority jobs %u; next %u\n",
            task_name(task), candidate, arrivals, next);
        lab_event(266, task, candidate, arrivals);
        lab_event(267, task, next, 0);
        if (next == candidate) {
            printf("%s test: response bound %u <= %u; passes\n",
                task_name(task), candidate, deadline);
            lab_event(268, task, candidate, 1);
            return 1;
        }
        LAB_ASSERT(next > candidate);
        candidate = next;
    }
    LAB_ASSERT(0);
    return 0;
}

static void release_job(unsigned task, unsigned slot, unsigned demand, unsigned deadline)
{
    LAB_ASSERT(job_count < 2 * MAX_HORIZON);
    Job *job = &jobs[job_count++];
    job->task = task;
    job->release = slot;
    job->due = slot + deadline;
    job->demand = demand;
    job->remaining = demand;
    lab_event(269, job_count, task, slot);
    lab_event(270, job_count, job->due, demand);
}

/* Choose the highest-priority unfinished job. For a tie within a task,
   the oldest released job wins: new releases never overwrite old jobs. */
static unsigned choose_job(void)
{
    unsigned selected = job_count;
    for (unsigned i = 0; i < job_count; ++i) {
        if (jobs[i].remaining != 0 &&
            (selected == job_count || jobs[i].task < jobs[selected].task))
            selected = i;
    }
    return selected;
}

int main(void)
{
    if (HIGH_PERIOD < 2 || HIGH_PERIOD > 6 || LOW_PERIOD < 7 || LOW_PERIOD > 10 ||
        HIGH_DEMAND < 1 || HIGH_DEMAND > HIGH_PERIOD ||
        LOW_DEMAND < 1 || LOW_DEMAND > LOW_PERIOD ||
        HIGH_DEADLINE < 1 || HIGH_DEADLINE > HIGH_PERIOD ||
        LOW_DEADLINE < 1 || LOW_DEADLINE > LOW_PERIOD ||
        HORIZON < 1 || HORIZON > MAX_HORIZON || MAX_HORIZON != 60) {
        puts("Invalid bounded model inputs");
        return 1;
    }

    puts("Concept model: one preemptive logical core; no kernel");
    printf("H: T %u, C %u, D %u; L: T %u, C %u, D %u\n",
        (unsigned)HIGH_PERIOD, (unsigned)HIGH_DEMAND, (unsigned)HIGH_DEADLINE,
        (unsigned)LOW_PERIOD, (unsigned)LOW_DEMAND, (unsigned)LOW_DEADLINE);
    lab_event(262, 1, HIGH_PERIOD, HIGH_DEMAND);
    lab_event(263, 1, HIGH_DEADLINE, 0);
    lab_event(262, 2, LOW_PERIOD, LOW_DEMAND);
    lab_event(263, 2, LOW_DEADLINE, 0);
    lab_event(264, 0, HORIZON, 0);
    unsigned numerator = HIGH_DEMAND * LOW_PERIOD + LOW_DEMAND * HIGH_PERIOD;
    unsigned denominator = HIGH_PERIOD * LOW_PERIOD;
    printf("Utilization: %u/%u (%s one-core capacity)\n",
        numerator, denominator, numerator < denominator ? "below" :
        numerator == denominator ? "equals" : "above");
    lab_event(265, 0, numerator, denominator);

    puts("Fixed-priority response test (conditional on model assumptions):");
    unsigned high_pass = response_test(1, HIGH_DEMAND, HIGH_DEADLINE);
    unsigned low_pass = response_test(2, LOW_DEMAND, LOW_DEADLINE);

    /* Separate finite schedule of actual modeled jobs: one service unit
       in [slot, slot+1), with completion at its ending boundary. */
    unsigned idle = 0, completed = 0, late = 0;
    /* The input check above establishes positive divisors. */
    unsigned high_period = HIGH_PERIOD, low_period = LOW_PERIOD;
    for (unsigned slot = 0; slot < HORIZON; ++slot) {
        if (slot % high_period == 0) release_job(1, slot, HIGH_DEMAND, HIGH_DEADLINE);
        if (slot % low_period == 0) release_job(2, slot, LOW_DEMAND, LOW_DEADLINE);
        unsigned selected = choose_job();
        if (selected == job_count) {
            schedule[slot] = '.';
            ++idle;
            lab_event(271, slot, 0, 0);
            continue;
        }
        Job *job = &jobs[selected];
        schedule[slot] = job->task == 1 ? 'H' : 'L';
        --job->remaining;
        lab_event(271, slot, selected + 1, job->remaining);
        if (job->remaining == 0) {
            job->completion = slot + 1;
            ++completed;
            unsigned miss = job->completion > job->due;
            late += miss;
            lab_event(272, selected + 1, job->completion, miss);
        }
    }
    schedule[HORIZON] = '\0';
    printf("Model slots (H/L service, . idle): %s\n", schedule);

    unsigned overdue = 0, censored = 0;
    for (unsigned i = 0; i < job_count; ++i) {
        const Job *job = &jobs[i];
        printf("Job %u (%s): release %u; due %u; demand %u; ",
            i + 1, task_name(job->task), job->release, job->due, job->demand);
        if (job->remaining == 0) {
            printf("completion %u; response %u; %s\n", job->completion,
                job->completion - job->release,
                job->completion > job->due ? "late" : "on time");
        } else {
            unsigned category = job->due <= HORIZON ? 1 : 2;
            if (category == 1) ++overdue;
            else ++censored;
            printf("remaining %u; %s\n", job->remaining,
                category == 1 ? "overdue at horizon" : "unfinished, deadline beyond horizon");
            lab_event(273, i + 1, job->remaining, category);
        }
    }
    LAB_ASSERT(completed + overdue + censored == job_count);
    printf("Model horizon: %u slots; jobs %u; completed %u; completed late %u\n",
        (unsigned)HORIZON, job_count, completed, late);
    printf("Overdue unfinished: %u; censored unfinished: %u; idle slots: %u\n",
        overdue, censored, idle);
    printf("Response test: %s\n",
        high_pass && low_pass ? "both task tests pass" : "cannot certify both tasks");
    lab_event(274, 0, job_count, idle);
    lab_event(275, 0, overdue, censored);
    lab_event(276, 0, high_pass, low_pass);
    lab_event(100, completed, late, HORIZON);
    return 0;
}
