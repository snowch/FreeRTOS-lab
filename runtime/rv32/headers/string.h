#ifndef LAB_STRING_H
#define LAB_STRING_H
#include <stddef.h>
void *memset(void *,int,size_t);
void *memcpy(void *,const void *,size_t);
int memcmp(const void *,const void *,size_t);
size_t strlen(const char *);
char *strncpy(char *,const char *,size_t);
#endif
