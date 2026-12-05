#ifndef LAB_STDDEF_H
#define LAB_STDDEF_H
/* RV32 ILP32. */
typedef unsigned int size_t;
typedef int ptrdiff_t;
#define NULL ((void *)0)
#define offsetof(type,member) ((size_t)&(((type *)0)->member))
#endif
