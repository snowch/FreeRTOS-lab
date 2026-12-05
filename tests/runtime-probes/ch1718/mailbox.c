/* Independent sequential model of one shared-port copied mailbox. */
#include <stdio.h>
#include "lab_model.h"
#define MAILBOX_DEPTH 2
#define ARBITRATION 0
#define RECEIVER_START 1
#define HORIZON 10
#define RECORDS 3
typedef struct{unsigned seq,value,accepted_slot;} Reading;
static Reading queue[RECORDS];
static unsigned head,count;
static void row(unsigned k,unsigned a,unsigned b,unsigned c){
    printf("%u %u %u %u\n",k,a,b,c);lab_event(k,a,b,c);
}
int main(void){
    if(MAILBOX_DEPTH<1||MAILBOX_DEPTH>3||ARBITRATION<0||ARBITRATION>1||
       RECEIVER_START<1||RECEIVER_START>3){
        printf("INVALID bounded model inputs\n");return 1;
    }
    unsigned cap=MAILBOX_DEPTH,next=1,attempted=0,accepted=0,rejected=0,received=0,dp=0,dr=0;
    for(unsigned t=0;t<HORIZON;t++){
        unsigned producer=next<=RECORDS,receiver=t>=RECEIVER_START&&count!=0;
        row(288,t,producer,receiver);
        unsigned grant=producer&&receiver?(ARBITRATION?2:1):producer?1:receiver?2:0;
        unsigned denied=producer&&receiver?(grant==1?2:1):0;
        row(289,t,grant,denied);dp+=denied==1;dr+=denied==2;
        if(grant==1){
            unsigned id=next++,value=id*10;attempted++;
            unsigned ok=count<cap;row(290,t,id,value);row(291,t,id,ok);
            if(ok){
                unsigned tail=(head+count)%cap;
                queue[tail].seq=id;queue[tail].value=value;queue[tail].accepted_slot=t;count++;accepted++;
            }else rejected++;
        }else if(grant==2){
            LAB_ASSERT(count>0);
            unsigned seq=queue[head].seq,value=queue[head].value,accepted_slot=queue[head].accepted_slot;
            head=(head+1)%cap;count--;received++;
            row(292,t,seq,value);row(293,t,seq,t-accepted_slot);
        }
        LAB_ASSERT(count<=cap&&attempted==accepted+rejected&&accepted==received+count);
        row(294,t,count,RECORDS+1-next);
    }
    row(295,attempted,received,rejected);row(296,accepted,dp,dr);
    row(297,count,RECORDS+1-next,0);row(100,received,rejected,HORIZON);return 0;
}
