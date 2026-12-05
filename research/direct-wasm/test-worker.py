from playwright.sync_api import sync_playwright
import json, os, shutil
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE',shutil.which('chromium')),args=['--no-sandbox'])
 pg=b.new_page()
 pg.on('pageerror',lambda e:print('pageerror',e,flush=True))
 pg.on('console',lambda e:print(e.type,e.text[:200],flush=True))
 pg.goto(os.environ.get('SPIKE_URL','http://127.0.0.1:8769/spike/worker-test.html'))
 pg.wait_for_function('window.testRun!==undefined')
 all_results={}
 for name, fixture, opts, repl in [
   ('starter','app.c',{},None),
   ('starter-edit','app.c',{},['value = 7;','value = 13;']),
   ('replay','app.c',{},None),
   ('equal','equal.c.fixture',{},None),
   ('no-slicing','equal.c.fixture',{'timeSlicing':0},None),
   ('mutex','priority.c.fixture',{},None),
   ('semaphore','priority.c.fixture',{},['resource=xSemaphoreCreateMutex();','resource=xSemaphoreCreateBinary(); xSemaphoreGive(resource);']),
   ('critical','critical.c.fixture',{},None),
   ('isr','isr.c.fixture',{},None),
   ('syntax','app.c',{},['value = 7;','value = ;']),
 ]:
   result=pg.evaluate('([f,o,r])=>window.testRun(f,o,r ?? undefined)',[fixture,opts,repl])
   print(name,json.dumps(result),flush=True)
   all_results[name]=result
 result=pg.evaluate('window.testStop()')
 print('stop',result,flush=True)
 all_results['stop']=result
 with open('worker-results.json','w') as f:json.dump(all_results,f,indent=2)
 b.close()
