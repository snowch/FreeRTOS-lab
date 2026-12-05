#ifndef LAB_STDIO_H
#define LAB_STDIO_H
/* Bounded freestanding browser console; no files, input or hosted libc.
 * printf supports only %u %d %x %s %c %% without modifiers. */
int printf(const char *format, ...);
int puts(const char *text);
int putchar(int character);
/* Optional lab-specific event capture boundary; not a standard C API. */
void lab_trace_seal(unsigned tick);
#endif
