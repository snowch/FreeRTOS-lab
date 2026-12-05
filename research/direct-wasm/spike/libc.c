#include <stddef.h>
void *memcpy(void *d,const void*s,size_t n){unsigned char *p=d; const unsigned char*q=s;while(n--)*p++=*q++;return d;}
void *memset(void*d,int c,size_t n){unsigned char*p=d;while(n--)*p++=c;return d;}
size_t strlen(const char*s){size_t n=0;while(s[n])++n;return n;}
int strcmp(const char*a,const char*b){while(*a&&*a==*b){a++;b++;}return (unsigned char)*a-(unsigned char)*b;}
