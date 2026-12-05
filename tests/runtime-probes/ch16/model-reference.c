/* Independent host-C oracle: count possible arrivals by enumeration; use
 * per-task FIFOs and cumulative service rather than mutate a common job
 * remaining-work array. stdout contract is the independent comparison seam. */
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef struct {int t,c,d,j;} Task;
typedef struct {int task,release,due,service;} Job;
static int arrivals(int span,int period)
{
    int n=0;
    for(int o=0;o<span;o+=period)n++;
    return n;
}
static int valid(Task h,Task l){
    return h.t>=2&&h.t<=6&&l.t>=7&&l.t<=10&&h.c>=1&&h.c<=h.t&&l.c>=1&&l.c<=l.t&&
           h.d>=1&&h.d<=h.t&&l.d>=1&&l.d<=l.t;
}
static int invalid(void){puts("INVALID bounded model inputs");return 1;}
static void response(Task h,Task l,int id,int jitter,int blocking){
    Task task=id==1?h:l;
    int c=task.c+blocking, r=c;
    for(int pass=0;pass<64;pass++){
        int nominal=r+task.j;
        if(nominal>task.d){
            if(jitter)printf("R-final %d %d %d %d 0\n",id,r,nominal,task.d);
            else printf("R-final %d %d 0\n",id,r);
            return;
        }
        int count=id==1?0:arrivals(r+h.j,h.t);
        int next=c+count*h.c;
        if(!jitter||id==2)printf("R %d %d %d %d\n",id,r,count,next);
        if(next==r){
            if(jitter)printf("R-final %d %d %d %d 1\n",id,r,nominal,task.d);
            else printf("R-final %d %d 1\n",id,r);
            return;
        }
        assert(next>r);r=next;
    }
    abort();
}
static int schedule(Task h,Task l,int horizon){
    Job jobs[120];int ids[2][120],len[2]={0,0},head[2]={0,0};
    int n=0,next_release[2]={0,0};
    Task ts[2]={h,l};
    while(next_release[0]<horizon||next_release[1]<horizon){
        int tid=next_release[0]<=next_release[1]?0:1;
        int r=next_release[tid];
        assert(r<horizon&&n<120);
        jobs[n]=(Job){tid,r,r+ts[tid].d,0};
        ids[tid][len[tid]++]=n++;
        next_release[tid]+=ts[tid].t;
    }
    int announce=0,late=0,completed=0,idle=0;
    for(int t=0;t<horizon;t++){
        while(announce<n&&jobs[announce].release==t){
            Job j=jobs[announce];printf("J %d %d %d %d\n",announce+1,j.task+1,j.release,j.due);announce++;
        }
        int pick=-1;
        for(int tid=0;tid<2;tid++){
            if(head[tid]<len[tid]&&jobs[ids[tid][head[tid]]].release<=t){pick=ids[tid][head[tid]];break;}
        }
        if(pick<0){printf("S %d 0 0\n",t);idle++;continue;}
        Job *job=&jobs[pick];
        int need=ts[job->task].c;
        job->service++;
        printf("S %d %d %d\n",t,pick+1,need-job->service);
        if(job->service==need){
            int miss=t+1>job->due;
            printf("C %d %d %d\n",pick+1,t+1,miss);
            head[job->task]++;completed++;late+=miss;
        }
    }
    int overdue=0,censored=0;
    for(int i=0;i<n;i++){
        int remaining=ts[jobs[i].task].c-jobs[i].service;
        if(remaining>0){
            int category=jobs[i].due<=horizon?1:2;
            printf("F %d %d %d\n",i+1,remaining,category);
            overdue+=category==1;censored+=category==2;
        }
    }
    assert(completed+overdue+censored==n);
    printf("SUM %d %d %d %d %d %d\n",n,completed,late,overdue,censored,idle);
    return 0;
}
int main(int argc,char **argv){
    int p[12];for(int i=2;i<argc;i++){assert(i-2<12);p[i-2]=atoi(argv[i]);}
    if(argc==9&&!strcmp(argv[1],"utilization")){
        Task h={p[0],p[1],p[2],0},l={p[3],p[4],p[5],0};
        if(!valid(h,l)||p[6]<1||p[6]>60)return invalid();
        printf("U %d %d\n",h.c*l.t+l.c*h.t,h.t*l.t);
        response(h,l,1,0,0);response(h,l,2,0,0);
        return schedule(h,l,p[6]);
    }
    if(argc==11&&!strcmp(argv[1],"jitter")){
        Task h={p[0],p[1],p[2],p[3]},l={p[4],p[5],p[6],p[7]};
        int blocking=p[8];
        if(!valid(h,l)||h.j<0||h.j>=h.t||l.j<0||l.j>=l.t||blocking<0||blocking>l.t)return invalid();
        response(h,l,1,1,0);response(h,l,2,1,blocking);return 0;
    }
    abort();
}
