/* Independent finite logical energy fixture; not MCU power. */
#include <stdio.h>
#include "lab_model.h"
#define SERVICE_MODE 0
#define POLL_PERIOD 2
#define ACTIVE_COST 10
#define SLEEP_COST 1
#define WAKE_COST 3
#define HORIZON 12
#define RECORDS 3
typedef struct{unsigned seq,arrived,value;} Reading;
static Reading pending[RECORDS];
static unsigned count;
static void row(unsigned kind,unsigned a,unsigned b,unsigned c){
    printf("%u %u %u %u\n",kind,a,b,c);lab_event(kind,a,b,c);
}
int main(void){
    if(SERVICE_MODE<0||SERVICE_MODE>1||POLL_PERIOD<1||POLL_PERIOD>4||
       ACTIVE_COST<0||ACTIVE_COST>20||SLEEP_COST<0||SLEEP_COST>20||WAKE_COST<0||WAKE_COST>20){
        printf("INVALID bounded model inputs\n");return 1;
    }
    unsigned period=POLL_PERIOD,active=0,wakes=0,handled=0,delay_max=0,was_active=0;
    for(unsigned slot=0;slot<HORIZON;slot++){
        if(slot==1||slot==5||slot==9){
            unsigned id=(slot-1)/4+1;
            LAB_ASSERT(count<RECORDS);
            pending[count].seq=id;pending[count].arrived=slot;pending[count].value=10*id;count++;
            row(270,id,slot,10*id);
        }
        unsigned on=SERVICE_MODE?count!=0:slot%period==0;
        unsigned wake=on&&!was_active;
        row(271,slot,on,wake);active+=on;wakes+=wake;was_active=on;
        if(on){
            for(unsigned i=0;i<count;i++){
                unsigned delay=slot-pending[i].arrived;
                row(272,pending[i].seq,slot,delay);
                LAB_ASSERT(pending[i].value==10*pending[i].seq);
                if(delay>delay_max)delay_max=delay;
                handled++;
            }
            count=0;
        }
    }
    for(unsigned i=0;i<count;i++)row(273,pending[i].seq,pending[i].arrived,pending[i].value);
    unsigned idle=HORIZON-active,ea=active*ACTIVE_COST,es=idle*SLEEP_COST,ew=wakes*WAKE_COST;
    LAB_ASSERT(handled+count==RECORDS);
    row(274,active,idle,wakes);row(275,handled,count,delay_max);row(276,ea,es,ew);
    row(100,ea+es+ew,handled,HORIZON);return 0;
}
