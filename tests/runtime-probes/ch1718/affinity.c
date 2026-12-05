/* Independent two-logical-core greedy fixture. No real concurrent threads. */
#include <stdio.h>
#include "lab_model.h"
#define CORE_COUNT 1
#define HIGH_AFFINITY 1
#define LOW_AFFINITY 3
#define HIGH_DEMAND 4
#define LOW_DEMAND 4
#define DEADLINE 5
#define HORIZON 12
static void row(unsigned k,unsigned a,unsigned b,unsigned c){
    printf("%u %u %u %u\n",k,a,b,c);lab_event(k,a,b,c);
}
int main(void){
    /* Diagnostic probe permits a shortened horizon to check censoring. */
    if(CORE_COUNT<1||CORE_COUNT>2||HIGH_AFFINITY<1||HIGH_AFFINITY>3||
       LOW_AFFINITY<1||LOW_AFFINITY>3||HIGH_DEMAND<1||HIGH_DEMAND>6||
       LOW_DEMAND<1||LOW_DEMAND>6||DEADLINE<1||DEADLINE>12||HORIZON<1||HORIZON>12){
        printf("INVALID bounded model inputs\n");return 1;
    }
    unsigned cores=CORE_COUNT,mask=(1u<<cores)-1;
    unsigned affinity[2]={HIGH_AFFINITY&mask,LOW_AFFINITY&mask};
    if(!affinity[0]||!affinity[1]){printf("INVALID bounded model inputs\n");return 1;}
    unsigned remaining[2]={HIGH_DEMAND,LOW_DEMAND},complete=0,miss=0;
    for(unsigned t=0;t<HORIZON;t++){
        unsigned assigned[2]={0,0};
        /* Assign each job once in priority order, lowest available allowed core. */
        for(unsigned j=0;j<2;j++)if(remaining[j]){
            for(unsigned c=0;c<cores;c++)if(!assigned[c]&&(affinity[j]&(1u<<c))){
                assigned[c]=j+1;break;
            }
        }
        LAB_ASSERT(!assigned[0]||assigned[0]!=assigned[1]);
        for(unsigned c=0;c<cores;c++){
            unsigned id=assigned[c];row(284,t,c,id);
            if(id){
                LAB_ASSERT(remaining[id-1]>0);remaining[id-1]--;
                row(285,id,t+1,remaining[id-1]);
                if(!remaining[id-1]){
                    unsigned late=t+1>DEADLINE;complete++;miss+=late;
                    row(286,id,t+1,late);
                }
            }
        }
    }
    for(unsigned j=0;j<2;j++)if(remaining[j])
        row(287,j+1,remaining[j],DEADLINE<=HORIZON?1:2);
    row(100,complete,miss,HORIZON);return 0;
}
