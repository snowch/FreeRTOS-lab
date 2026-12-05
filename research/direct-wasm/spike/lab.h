#ifndef LAB_H
#define LAB_H
#include <stdint.h>
/* Lab virtual hardware API: each call is one explicitly modeled tick boundary. */
void lab_tick(void);
void lab_value(uint32_t kind, uint32_t value);
void lab_set_interrupt(uint32_t tick, void (*handler)(void));
#endif
