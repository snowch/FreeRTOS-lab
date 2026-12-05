#ifndef LAB_MODEL_H
#define LAB_MODEL_H
/* Standalone, freestanding C teaching model. No FreeRTOS API, task
 * scheduler, or kernel timer is linked. A slot is an application
 * convention; the C program explicitly advances logical model time. */
void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b);
void lab_assert(unsigned line);
void lab_trace_seal(unsigned tick);
#define LAB_ASSERT(x) do { if (!(x)) lab_assert(__LINE__); } while (0)
/* Emit event kind 100 to complete a capture, or return from main for
 * a standalone console program. Kinds 1, 41 and 42 are
 * reserved exclusively for actual FreeRTOS kernel hooks; kind 90 is
 * reserved for the optional capture seal helper. */
#endif
