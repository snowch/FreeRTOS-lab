/* Independent single-threaded host oracle for a bounded teaching model.
 * No FreeRTOS, host threads, hardware atomics or deliberately racy C. */
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>

static unsigned rows[16][4], used;
void lab_event(unsigned kind, unsigned id, unsigned a, unsigned b)
{
    assert(used < sizeof rows / sizeof rows[0]);
    rows[used][0] = kind;
    rows[used][1] = id;
    rows[used][2] = a;
    rows[used++][3] = b;
}
void lab_assert(unsigned line)
{
    fprintf(stderr, "model assertion %u\n", line);
    exit(2);
}
extern int model_main(void);

static void require_row(unsigned index, unsigned kind, unsigned id, unsigned a, unsigned b)
{
    assert(index < used);
    assert(rows[index][0] == kind && rows[index][1] == id && rows[index][2] == a && rows[index][3] == b);
}
int main(int argc, char **argv)
{
    assert(argc == 3);
    unsigned start = (unsigned)strtoul(argv[1], NULL, 10);
    unsigned mode = (unsigned)strtoul(argv[2], NULL, 10);
    assert(mode <= 3);
    assert(model_main() == 0);
    /* Explicit mathematical expectations per schedule: each row is
     * operation ID, shared count afterwards, held local value. */
    const unsigned cases[4][4][3] = {
        {{11,start,start},{21,start,start},{12,start+1,start},{22,start+1,start}},
        {{13,start+1,start+1},{23,start+2,start+2},{0,0,0},{0,0,0}},
        {{14,start,1},{24,start,1},{5,start+2,2},{0,0,0}},
        {{11,start,start},{12,start+1,start},{21,start+1,start+1},{22,start+2,start+1}}
    };
    const unsigned lengths[4] = {4,2,3,4};
    unsigned count = lengths[mode];
    unsigned final = start + (mode == 0 ? 1 : 2);
    assert(used == 2*count+2);
    require_row(0,93,0,start,mode);
    for (unsigned i=0; i<count; i++) {
        require_row(2*i+1,91,cases[mode][i][0],i+1,cases[mode][i][1]);
        require_row(2*i+2,92,cases[mode][i][0],i+1,cases[mode][i][2]);
    }
    require_row(2*count+1,100,count,final,count);
    printf("PASS: native independent interleaving model start=%u mode=%u final=%u\n",start,mode,final);
    return 0;
}
