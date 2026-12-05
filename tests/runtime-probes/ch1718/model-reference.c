/* Independent native host-C oracle. Different implementation: analytically
 * assigned delivery slots, slot-state scan, exhaustive greedy placement
 * ranking, and a shifted FIFO of immutable values. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <assert.h>
static void row(int k,int a,int b,int c){printf("%d %d %d %d\n",k,a,b,c);}
static int invalid(void){puts("INVALID bounded model inputs");return 1;}
static int between(int x,int l,int h){return x>=l&&x<=h;}
static int polling(int *p){
    int mode=p[0],period=p[1],a=p[2],s=p[3],w=p[4];
    if(!between(mode,0,1)||!between(period,1,4)||!between(a,0,20)||!between(s,0,20)||!between(w,0,20))
        return invalid();
    int arrival[3]={1,5,9},service[3],on[12]={0},n=0,wakes=0,handled=0,max_delay=0;
    for(int i=0;i<3;i++){
        service[i]=mode?arrival[i]:((arrival[i]+period-1)/period)*period;
        if(mode&&service[i]<12)on[service[i]]=1;
    }
    if(!mode)for(int i=0;i<12;i+=period)on[i]=1;
    for(int t=0;t<12;t++){
        for(int i=0;i<3;i++)if(arrival[i]==t)row(270,i+1,t,(i+1)*10);
        int wake=on[t]&&(t==0||!on[t-1]);row(271,t,on[t],wake);n+=on[t];wakes+=wake;
        for(int i=0;i<3;i++)if(service[i]==t){
            int delay=t-arrival[i];row(272,i+1,t,delay);handled++;
            if(delay>max_delay)max_delay=delay;
        }
    }
    for(int i=0;i<3;i++)if(service[i]>=12)row(273,i+1,arrival[i],(i+1)*10);
    row(274,n,12-n,wakes);row(275,handled,3-handled,max_delay);
    row(276,n*a,(12-n)*s,wakes*w);row(100,n*a+(12-n)*s+wakes*w,handled,12);return 0;
}
static int suppression(int *p){
    int mode=p[0],period=p[1],threshold=p[2],a=p[3],s=p[4],m=p[5],w=p[6];
    if(!between(mode,0,1)||!between(period,5,10)||!between(threshold,1,20)||
       !between(a,0,20)||!between(s,0,20)||!between(m,0,20)||!between(w,0,20))return invalid();
    int active[20]={0};for(int t=0;t<20;t+=period)active[t]=1;
    int n=0,wakes=0,suppressed=0,maintenance=0;
    for(int t=0;t<20;){
        if(active[t]){row(277,t,t!=0,0);n++;wakes+=t!=0;t++;}
        else{
            int start=t;while(t<20&&!active[t])t++;
            int count=t-start,skip=mode&&count>=threshold?count:0;
            row(278,start,t,count);row(279,start,skip,count-skip);
            suppressed+=skip;maintenance+=count-skip;
        }
    }
    int ea=n*a,es=(20-n)*s,em=maintenance*m,ew=wakes*w,total=ea+es+em+ew;
    assert(maintenance+suppressed==20-n);
    row(280,n,20-n,wakes);row(281,maintenance,suppressed,total);row(282,ea,es,em);row(283,ew,0,0);
    row(100,total,n,20);return 0;
}
/* Higher score is lexicographically preferred: H core0 > H core1 > no H,
 * then L core0 > L core1 > no L. This enumerates feasible placements;
 * unlike the guest's sequential job/core scan, it tests the documented
 * greedy priority before lower-priority capacity, not maximum packing. */
static int rank(int c0,int c1){
    int h=c0==1?2:c1==1?1:0,l=c0==2?2:c1==2?1:0;
    return 3*h+l;
}
static int allowed(int id,int core,int *mask,int *remaining){
    return id==0||((mask[id-1]&(1<<core))&&remaining[id-1]>0);
}
static int affinity(int *p){
    int cores=p[0],h=p[1],l=p[2],hc=p[3],lc=p[4],due=p[5],horizon=p[6];
    if(!between(cores,1,2)||!between(h,1,3)||!between(l,1,3)||
       !between(hc,1,6)||!between(lc,1,6)||!between(due,1,12)||!between(horizon,1,12))return invalid();
    int active=(1<<cores)-1,mask[2]={h&active,l&active},rem[2]={hc,lc},done=0,misses=0;
    if(!mask[0]||!mask[1])return invalid();
    for(int t=0;t<horizon;t++){
        int best=-1,pick[2]={0,0};
        for(int c0=0;c0<=2;c0++)for(int c1=0;c1<=(cores==2?2:0);c1++){
            if(c0&&c0==c1)continue;
            if(!allowed(c0,0,mask,rem)||!allowed(c1,1,mask,rem))continue;
            int score=rank(c0,c1);
            if(score>best){best=score;pick[0]=c0;pick[1]=c1;}
        }
        assert(best>=0);
        for(int c=0;c<cores;c++){
            int id=pick[c];row(284,t,c,id);
            if(id){
                rem[id-1]--;row(285,id,t+1,rem[id-1]);
                if(rem[id-1]==0){int late=t+1>due;done++;misses+=late;row(286,id,t+1,late);}
            }
        }
    }
    for(int i=0;i<2;i++)if(rem[i])row(287,i+1,rem[i],due<=horizon?1:2);
    row(100,done,misses,horizon);return 0;
}
static int mailbox(int *p){
    int depth=p[0],mode=p[1],start=p[2];
    if(!between(depth,1,3)||!between(mode,0,1)||!between(start,1,3))return invalid();
    /* Immutable offered values, FIFO list with explicit shift on reception. */
    int ids[3],values[3],accepted_at[3],size=0,offer=0,received=0,rejected=0,accepted=0,dp=0,dr=0;
    for(int t=0;t<10;t++){
        int wants_p=offer<3,wants_r=t>=start&&size>0;
        row(288,t,wants_p,wants_r);
        int choices[2]={mode?2:1,mode?1:2},grant=0,denied=0;
        for(int i=0;i<2;i++){
            int wants=choices[i]==1?wants_p:wants_r;
            if(wants){if(!grant)grant=choices[i];else denied=choices[i];}
        }
        row(289,t,grant,denied);dp+=denied==1;dr+=denied==2;
        if(grant==1){
            int seq=++offer,value=10*seq,ok=size<depth;
            row(290,t,seq,value);row(291,t,seq,ok);
            if(ok){ids[size]=seq;values[size]=value;accepted_at[size++]=t;accepted++;}else rejected++;
        }
        if(grant==2){
            assert(size>0);row(292,t,ids[0],values[0]);row(293,t,ids[0],t-accepted_at[0]);received++;
            size--;
            for(int i=0;i<size;i++){ids[i]=ids[i+1];values[i]=values[i+1];accepted_at[i]=accepted_at[i+1];}
        }
        assert(accepted==received+size&&offer==accepted+rejected);
        row(294,t,size,3-offer);
    }
    row(295,offer,received,rejected);row(296,accepted,dp,dr);row(297,size,3-offer,0);
    row(100,received,rejected,10);return 0;
}
int main(int argc,char **argv){
    int p[8];
    assert(argc>=2&&argc<=10);for(int i=2;i<argc;i++)p[i-2]=atoi(argv[i]);
    if(argc==7&&!strcmp(argv[1],"polling-energy"))return polling(p);
    if(argc==9&&!strcmp(argv[1],"tick-suppression"))return suppression(p);
    if(argc==9&&!strcmp(argv[1],"affinity"))return affinity(p);
    if(argc==5&&!strcmp(argv[1],"mailbox"))return mailbox(p);
    abort();
}
