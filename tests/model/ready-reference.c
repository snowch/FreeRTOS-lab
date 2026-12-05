/* Independent standalone oracle. Select from the actual scripted ready set,
 * using the greatest priority then least circular distance from the last
 * selected member. Compare every model event, not a kernel claim. */
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>

static unsigned events[20][4], count;
void lab_event(unsigned k,unsigned id,unsigned a,unsigned b)
{
    assert(count<20);
    events[count][0]=k; events[count][1]=id;
    events[count][2]=a; events[count++][3]=b;
}
void lab_assert(unsigned line) {fprintf(stderr,"model assertion %u\n",line);exit(2);}
extern int model_main(void);
int main(int argc,char **argv)
{
    assert(argc==4);
    unsigned prio[4]={0,(unsigned)strtoul(argv[1],NULL,10),(unsigned)strtoul(argv[2],NULL,10),(unsigned)strtoul(argv[3],NULL,10)};
    const unsigned masks[]={3,3,7,2,3,0};
    unsigned last[4]={0,3,3,3};
    assert(model_main()==0);
    assert(count==19);
    for(unsigned d=0;d<6;++d){
        unsigned p=0,selected=0,distance=4;
        for(unsigned t=1;t<=3;++t){
            if(!(masks[d]&(1u<<(t-1))))continue;
            unsigned candidate=(t+3-last[prio[t]]-1)%3+1;
            if(prio[t]>p || (prio[t]==p && candidate<distance)){
                selected=t;p=prio[t];distance=candidate;
            }
        }
        unsigned next=0;
        if(selected){last[p]=selected;next=selected%3+1;}
        unsigned packed=prio[1]+16*prio[2]+256*prio[3];
        unsigned expected[3][4]={{79,d,masks[d],packed},{80,d,selected,p},{81,d,p,next}};
        for(unsigned i=0;i<3;++i)for(unsigned j=0;j<4;++j)
            assert(events[3*d+i][j]==expected[i][j]);
    }
    assert(events[18][0]==100&&events[18][1]==6&&events[18][2]==0&&events[18][3]==5);
    printf("PASS: native independent ready-list model A=%u B=%u H=%u\n",prio[1],prio[2],prio[3]);
    return 0;
}
