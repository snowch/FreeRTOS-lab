import argparse
import json
from pathlib import Path
parser = argparse.ArgumentParser(description="Validate both independent browser-result matrices")
parser.add_argument("--recorded", action="store_true", help="Validate committed captured evidence instead of latest local test results")
args = parser.parse_args()
directory = Path(__file__).resolve().parent / "records" if args.recorded else Path(".")
r=json.loads((directory / "worker-results.json").read_text())
assert all(r[k]['type']=='result' and r[k]['crossOriginIsolated'] is False for k in
           ['starter','starter-edit','replay','equal','no-slicing','mutex','semaphore','critical','isr'])
def events(case,kind=None):
 return [e for e in r[case]['events'] if kind is None or e['kind']==kind]
def vals(case,kind):
 return [(e['tick'],e['value']) for e in events(case,kind)]
# Derived independently: sum of n arithmetic-series sensor readings plus the local initial 100.
for case,initial in [('starter',7),('starter-edit',13)]:
 assert vals(case,101)==[(4*n,100+(n+1)*initial+3*n*(n+1)//2) for n in range(6)]
 assert vals(case,102)==[(4*n,initial+3*n) for n in range(6)]
 for tick,_ in vals(case,101):
  by_tick=[(e['kind'],e['value'])for e in events(case) if e['tick']==tick]
  index=next(i for i,pair in enumerate(by_tick) if pair[0]==102)
  assert by_tick[index+1]==(0,3) and by_tick[index+2][0]==101
assert r['starter']['events']==r['replay']['events']
assert r['starter']['buildId']==r['replay']['buildId']!=r['starter-edit']['buildId']
for case,expected in [('equal',[102,101,102,101,102,101]),('no-slicing',[102,102,102,101,101,101])]:
 evidence=[e for e in events(case) if e['kind']>=100]
 assert [e['kind']for e in evidence]==expected
 assert [e['tick']for e in evidence]==list(range(6))
 for kind in [101,102]:assert [e['value'] for e in evidence if e['kind']==kind]==[0,1,2]
assert vals('mutex',3)==[(2,3)] and vals('mutex',4)==[(5,1)]
assert vals('mutex',100)==[(2,1),(5,2)] and vals('mutex',101)[0]==(5,1)
assert not events('semaphore',3) and not events('semaphore',4)
assert vals('semaphore',100)==[(2,1),(9,2)] and vals('semaphore',101)[0]==(3,1)
assert [(e['kind'],e['value'])for e in events('critical') if e['kind']>=100]==[(100,1),(100,2),(101,42),(100,3)]
assert vals('isr',5)==[(3,0)] and vals('isr',6)==[(3,0)] and vals('isr',101)==[(3,99)]
assert events('isr',5)[0]['seq']<events('isr',6)[0]['seq']<events('isr',101)[0]['seq']
assert r['syntax']['type']=='error' and 'expected expression' in r['syntax']['message'] and 'lab/app.c:18:22' in r['syntax']['message'] and 'events' not in r['syntax']
assert r['stop']['type']=='stopped'
print('PASS: 11 dedicated browser-worker scenarios, actual kernel invariants')
ext=json.loads((directory / 'extra-results.json').read_text())
for case,sensor in [('native-order',731),('native-order-edit',1937)]:
 row=ext[case]
 assert row['type']=='result',row
 assert row['crossOriginIsolated'] is False
 for kind,expected in [(101,list(range(1,9))),(102,[sensor]),(103,[42])]:
  assert [e['value']for e in row['events'] if e['kind']==kind]==expected
assert ext['native-order']['buildId']!=ext['native-order-edit']['buildId']
assert ext['event-cap']['type']=='error' and 'Trace event limit exceeded' in ext['event-cap']['message']
print('PASS: native reference equivalent invariant under browser 4x throttle and trace cap')
