/* Independent integer recurrence probe; no kernel or physical workload. */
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
static unsigned ceil_div(unsigned n,unsigned d){return n/d+(n%d!=0);}
static void result(unsigned id,unsigned r,unsigned j,unsigned d,unsigned pass)
{
    printf("R-final %u %u %u %u %u\n",id,r,r+j,d,pass);
    lab_event(268,id,r+j,pass);
}
static void low_response(void)
{
    unsigned r=LOW_DEMAND+LOW_BLOCKING;
    for(unsigned step=0;step<=32;step++){
        if(r+LOW_JITTER>LOW_DEADLINE){result(2,r,LOW_JITTER,LOW_DEADLINE,0);return;}
        unsigned arrivals=ceil_div(r+HIGH_JITTER,HIGH_PERIOD);
        unsigned n=LOW_DEMAND+LOW_BLOCKING+arrivals*HIGH_DEMAND;
        printf("R 2 %u %u %u\n",r,arrivals,n);
        lab_event(267,step,r,n);
        LAB_ASSERT(n>=r);
        if(n==r){result(2,r,LOW_JITTER,LOW_DEADLINE,1);return;}
        r=n;
    }
    LAB_ASSERT(0);
}
int main(void)
{
    if(HIGH_PERIOD<2||HIGH_PERIOD>6||LOW_PERIOD<7||LOW_PERIOD>10||
        HIGH_DEMAND<1||HIGH_DEMAND>HIGH_PERIOD||LOW_DEMAND<1||LOW_DEMAND>LOW_PERIOD||
        HIGH_DEADLINE<1||HIGH_DEADLINE>HIGH_PERIOD||LOW_DEADLINE<1||LOW_DEADLINE>LOW_PERIOD||
        HIGH_JITTER<0||HIGH_JITTER>=HIGH_PERIOD||LOW_JITTER<0||LOW_JITTER>=LOW_PERIOD||LOW_BLOCKING<0||LOW_BLOCKING>LOW_PERIOD){
        printf("INVALID bounded model inputs\n");return 1;
    }
    result(1,HIGH_DEMAND,HIGH_JITTER,HIGH_DEADLINE,HIGH_DEMAND+HIGH_JITTER<=HIGH_DEADLINE);
    low_response();
    lab_event(100,0,0,0);return 0;
}
