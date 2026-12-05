/* Independent native C calculations for the three teaching policies.
 * The lesson's compiled main() is called as model_main; its event sink is
 * supplied here. No kernel or emulator is part of this independent oracle. */
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static unsigned events[128][4], count;

void lab_event(unsigned kind,unsigned id,unsigned a,unsigned b) {
    assert(count<sizeof events/sizeof events[0]);
    events[count][0]=kind;events[count][1]=id;events[count][2]=a;events[count][3]=b;
    count++;
}
void lab_assert(unsigned line) {
    fprintf(stderr,"Model assertion at line %u\n",line);
    exit(2);
}
extern int model_main(void);

static unsigned unique(unsigned kind,unsigned id,unsigned time,unsigned extra) {
    unsigned position=count, found=0;
    for(unsigned i=0;i<count;i++)if(events[i][0]==kind){
        assert(events[i][1]==id && events[i][2]==time && events[i][3]==extra);
        position=i;
        found++;
    }
    assert(found==1);
    return position;
}

static unsigned minimum(unsigned a,unsigned b){return a<b?a:b;}

int main(int argc,char **argv) {
    assert(argc==6);
    const char *policy=argv[1];
    unsigned work=(unsigned)strtoul(argv[2],NULL,10);
    unsigned button=(unsigned)strtoul(argv[3],NULL,10);
    unsigned chunk=(unsigned)strtoul(argv[4],NULL,10);
    unsigned horizon=(unsigned)strtoul(argv[5],NULL,10);
    unsigned observed, complete;
    /* Closed-form independent calculations — not the lesson's event loop. */
    if(!strcmp(policy,"polling")) {
        observed=work>button?work:button;
        complete=work;
    } else if(!strcmp(policy,"state-machine")) {
        observed=button; complete=work;
    } else {
        assert(!strcmp(policy,"cooperative"));
        assert(chunk>0);
        unsigned next_return=((button+chunk-1)/chunk)*chunk;
        observed=button<work?minimum(work,next_return):button;
        complete=work+(observed<work?1:0);
    }
    assert(model_main()==0);
    assert(unique(50,1,0,work)==0);
    const unsigned arrival=unique(52,2,button,0);
    const unsigned observation=unique(53,2,observed,0);
    unsigned finish=unique(51,1,complete,0);
    assert(arrival<observation);
    assert(unique(100,1,observed-button,horizon)==count-1);
    for(unsigned i=0;i<count;i++)assert((events[i][0]>=50&&events[i][0]<=55) || events[i][0]==100);
    if(!strcmp(policy,"polling") || !strcmp(policy,"state-machine")) {
        unsigned first=!strcmp(policy,"polling")?work:0, expected=first;
        for(unsigned i=0;i<count;i++)if(events[i][0]==54){
            assert(events[i][1]==2&&events[i][2]==expected++&&events[i][3]==0);
            if(events[i][2]==observed)assert(i<observation);
        }
        assert(expected==horizon);
        if(first)assert(finish<observation);
        else {
            unsigned transitions=0;
            for(unsigned i=0;i<count;i++)if(events[i][0]==55){
                assert(events[i][1]==1);
                assert(events[i][2]==(transitions?work:0));
                assert(events[i][3]==(transitions?2:1));
                transitions++;
            }
            assert(transitions==2);
        }
    } else {
        unsigned sensor_work=0, next_available=0, status_count=0;
        for(unsigned i=0;i<count;i++)if(events[i][0]==54){
            unsigned id=events[i][1], start=events[i][2], len=events[i][3];
            assert(start>=next_available && len>0);
            next_available=start+len;
            if(id==1){
                assert(len<=chunk && sensor_work+len<=work);
                sensor_work+=len;
            } else {
                assert(id==2&&start==observed&&len==1&&i<observation);
                status_count++;
            }
        }
        assert(sensor_work==work&&status_count==1);
    }
    printf("PASS: model %s work=%u input=%u chunk=%u observed=%u delay=%u complete=%u horizon=%u\n",
        policy,work,button,chunk,observed,observed-button,complete,horizon);
    return 0;
}
