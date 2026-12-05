/* Independent logical idle-window arithmetic; no actual tickless port. */
#include <stdio.h>
#include "lab_model.h"
#define SUPPRESS_IDLE_TICKS 0
#define PERIOD_TICKS 8
#define MIN_IDLE_TICKS 4
#define ACTIVE_COST 10
#define SLEEP_COST 1
#define IDLE_TICK_COST 2
#define WAKE_COST 3
#define HORIZON 20
static void row(unsigned k,unsigned a,unsigned b,unsigned c){
    printf("%u %u %u %u\n",k,a,b,c);lab_event(k,a,b,c);
}
int main(void){
    if(SUPPRESS_IDLE_TICKS<0||SUPPRESS_IDLE_TICKS>1||PERIOD_TICKS<5||PERIOD_TICKS>10||
       MIN_IDLE_TICKS<1||MIN_IDLE_TICKS>20||ACTIVE_COST<0||ACTIVE_COST>20||
       SLEEP_COST<0||SLEEP_COST>20||IDLE_TICK_COST<0||IDLE_TICK_COST>20||WAKE_COST<0||WAKE_COST>20){
        printf("INVALID bounded model inputs\n");return 1;
    }
    unsigned period=PERIOD_TICKS;
    unsigned slot=0,active=0,idle=0,appwakes=0,maintenance=0,suppressed=0;
    while(slot<HORIZON){
        LAB_ASSERT(slot%period==0);
        unsigned wake=slot!=0;row(277,slot,wake,0);active++;appwakes+=wake;
        unsigned start=slot+1,end=slot+period;
        if(end>HORIZON)end=HORIZON;
        unsigned n=end-start,skip=SUPPRESS_IDLE_TICKS&&n>=MIN_IDLE_TICKS?n:0;
        if(n){row(278,start,end,n);row(279,start,skip,n-skip);}
        idle+=n;suppressed+=skip;maintenance+=n-skip;slot=end;
    }
    unsigned ea=active*ACTIVE_COST,es=idle*SLEEP_COST,em=maintenance*IDLE_TICK_COST,ew=appwakes*WAKE_COST;
    LAB_ASSERT(active+idle==HORIZON&&maintenance+suppressed==idle);
    row(280,active,idle,appwakes);row(281,maintenance,suppressed,ea+es+em+ew);
    row(282,ea,es,em);row(283,ew,0,0);row(100,ea+es+em+ew,active,HORIZON);return 0;
}
