/* Independent kernel-free finite logical work model for Ch16 qualification. */
#include <stdio.h>
#include "lab_model.h"
#define HIGH_PERIOD 5
#define HIGH_DEMAND 2
#define HIGH_DEADLINE 5
#define LOW_PERIOD 7
#define LOW_DEMAND 4
#define LOW_DEADLINE 7
#define HORIZON 35
#define LIMIT 60
typedef struct {unsigned task,release,due,left;} Job;
static Job jobs[2*LIMIT];
static unsigned count;
static unsigned ceil_div(unsigned n,unsigned d){return n/d+(n%d!=0);}
static void response(unsigned id,unsigned demand,unsigned deadline)
{
    unsigned current=demand;
    for(unsigned i=0;i<=LIMIT;i++){
        if(current>deadline){printf("R-final %u %u 0\n",id,current);return;}
        unsigned hp=id==2?ceil_div(current,HIGH_PERIOD):0;
        unsigned next=demand+hp*HIGH_DEMAND;
        printf("R %u %u %u %u\n",id,current,hp,next);
        lab_event(260,id,current,next);
        if(next==current){printf("R-final %u %u 1\n",id,current);return;}
        LAB_ASSERT(next>=current);current=next;
    }
    LAB_ASSERT(0);
}
static void release(unsigned task,unsigned t,unsigned d,unsigned c)
{
    LAB_ASSERT(count<2*LIMIT);
    unsigned i=count++;
    jobs[i].task=task;jobs[i].release=t;jobs[i].due=t+d;jobs[i].left=c;
    printf("J %u %u %u %u\n",i+1,task,t,t+d);
    lab_event(261,i+1,task,t);
}
int main(void)
{
    if(HIGH_PERIOD<2||HIGH_PERIOD>6||LOW_PERIOD<7||LOW_PERIOD>10||
        HIGH_DEMAND<1||HIGH_DEMAND>HIGH_PERIOD||LOW_DEMAND<1||LOW_DEMAND>LOW_PERIOD||
        HIGH_DEADLINE<1||HIGH_DEADLINE>HIGH_PERIOD||LOW_DEADLINE<1||LOW_DEADLINE>LOW_PERIOD||
        HORIZON<1||HORIZON>LIMIT){printf("INVALID bounded model inputs\n");return 1;}
    printf("U %u %u\n",(unsigned)(HIGH_DEMAND*LOW_PERIOD+LOW_DEMAND*HIGH_PERIOD),
        (unsigned)(HIGH_PERIOD*LOW_PERIOD));
    response(1,HIGH_DEMAND,HIGH_DEADLINE);response(2,LOW_DEMAND,LOW_DEADLINE);
    unsigned late=0,done=0,idle=0;
    unsigned hp=HIGH_PERIOD,lp=LOW_PERIOD;
    for(unsigned t=0;t<HORIZON;t++){
        if(t%hp==0)release(1,t,HIGH_DEADLINE,HIGH_DEMAND);
        if(t%lp==0)release(2,t,LOW_DEADLINE,LOW_DEMAND);
        unsigned pick=count;
        for(unsigned i=0;i<count;i++)
            if(jobs[i].left&&(pick==count||jobs[i].task<jobs[pick].task))pick=i;
        if(pick==count){printf("S %u 0 0\n",t);lab_event(262,t,0,0);idle++;continue;}
        unsigned rest=--jobs[pick].left;
        printf("S %u %u %u\n",t,pick+1,rest);lab_event(262,t,pick+1,rest);
        if(rest==0){
            unsigned miss=t+1>jobs[pick].due;late+=miss;done++;
            printf("C %u %u %u\n",pick+1,t+1,miss);lab_event(263,pick+1,t+1,miss);
        }
    }
    unsigned overdue=0,censored=0;
    for(unsigned i=0;i<count;i++)if(jobs[i].left){
        unsigned category=jobs[i].due<=HORIZON?1:2;
        if(category==1)overdue++;else censored++;
        printf("F %u %u %u\n",i+1,jobs[i].left,category);
        lab_event(264,i+1,jobs[i].left,category);
    }
    LAB_ASSERT(done+overdue+censored==count);
    printf("SUM %u %u %u %u %u %u\n",count,done,late,overdue,censored,idle);
    lab_event(100,done,late,HORIZON);return 0;
}
