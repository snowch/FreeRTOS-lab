from playwright.sync_api import sync_playwright
import json, os, shutil
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE',shutil.which('chromium')),args=['--no-sandbox'])
 pg=b.new_page(viewport={"width":375,"height":812},is_mobile=True,has_touch=True)
 session=pg.context.new_cdp_session(pg)
 session.send('Emulation.setCPUThrottlingRate',{'rate':4})
 pg.goto(os.environ.get('SPIKE_URL','http://127.0.0.1:8769/spike/worker-test.html'))
 pg.wait_for_function('window.testRun!==undefined')
 results={}
 for name,fixture,repl in [
   ('native-order','native.c.fixture',None),
   ('native-order-edit','native.c.fixture',['#define SENSOR_VALUE 731','#define SENSOR_VALUE 1937']),
   ('event-cap','event-cap.c.fixture',None),
 ]:
   result=pg.evaluate('([f,r])=>window.testRun(f,{timeoutMs:90000},r ?? undefined)',[fixture,repl])
   print(name,json.dumps(result),flush=True)
   results[name]=result
 with open('extra-results.json','w') as f:json.dump(results,f,indent=2)
 b.close()
