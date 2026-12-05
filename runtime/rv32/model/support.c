/* Standalone model guest support. No kernel, port, timer or scheduler
 * implementation. The application alone computes all logical slots. */
#include <stddef.h>
#include "lab_model.h"

void *memset(void *dest, int value, size_t length)
{
    unsigned char *p = dest;
    for (size_t i = 0; i < length; ++i) p[i] = (unsigned char)value;
    return dest;
}
void *memcpy(void *dest, const void *src, size_t length)
{
    unsigned char *p = dest;
    const unsigned char *q = src;
    for (size_t i = 0; i < length; ++i) p[i] = q[i];
    return dest;
}
int memcmp(const void *left, const void *right, size_t length)
{
    const unsigned char *p = left, *q = right;
    for (size_t i = 0; i < length; ++i) if (p[i] != q[i]) return p[i] - q[i];
    return 0;
}
size_t strlen(const char *text)
{
    size_t n = 0;
    while (text[n]) ++n;
    return n;
}
char *strncpy(char *dest, const char *src, size_t length)
{
    size_t i = 0;
    for (; i < length && src[i]; ++i) dest[i] = src[i];
    for (; i < length; ++i) dest[i] = 0;
    return dest;
}

/* Same bounded emulated event sink as the real-kernel profile. One
 * MMIO store commits an entire record. Logical time is supplied by C. */
static void emit(unsigned kind, unsigned id, unsigned a, unsigned b)
{
    volatile unsigned record[4] = {kind, id, a, b};
    *(volatile unsigned *)0x10000000 = (unsigned)record;
}
void lab_assert(unsigned line)
{
    emit(99, 0, line, 0);
    for (;;) {}
}
void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b)
{
    if (kind == 1 || kind == 41 || kind == 42 || kind == 90) lab_assert(1002);
    emit(kind, id, a, b);
}

/* Seal capture, not execution or the underlying time source. */
void lab_trace_seal(unsigned tick) { emit(90,0,tick,0); }
