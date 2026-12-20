import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,realpath,rm} from 'node:fs/promises';
import {resolve,join,dirname,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {createServer} from 'vite';

const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)),'..'));
const teacher=process.argv.includes('--teacher'),resultSheet=process.argv.includes('--result-sheet'),feedback=process.argv.includes('--feedback');
const chrome=process.env.CHROME_BINARY||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'google-chrome');
const directory=await mkdtemp(join(root,'.ua-matching-browser-'));
const local=relative(root,await realpath(directory));
assert.ok(local.startsWith('.ua-matching-browser-')&&!local.includes(sep));
let vite,proc,debug;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function eventually(fn, milliseconds=12000){
  const end=Date.now()+milliseconds;
  let last;
  do {try{const x=await fn();if(x)return x;}catch(error){last=error;}await sleep(80);}while(Date.now()<end);
  throw last??new Error('Timed out waiting for isolated Chrome');
}
try{
  vite=await createServer({root,configFile:false,cacheDir:join(directory,'vite'),server:{host:'127.0.0.1',port:0,hmr:false,fs:{allow:[root,resolve(root,'../teacher-web'),resolve(root,'../../packages/test-content')]},watch:{ignored:['**/.ua-matching-browser-*/**']}},
    plugins:[{name:'matching-browser-test-only',configureServer(app){
      app.middlewares.use('/__matching_fixture',(_req,res)=>{
        res.setHeader('content-type','text/html; charset=utf-8');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/tests/fixtures/'+(feedback?'feedback-modal-browser.ts':resultSheet?'student-result-sheet-browser.tsx':teacher?'staging-matching-teacher-browser.mjs':'staging-matching-browser.tsx')+'"></script>');
      });
    }}]});
  await vite.listen();
  const port=vite.httpServer.address().port;
  const profile=join(directory,'chrome');
  proc=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--disable-sync','--remote-debugging-port=0',
    '--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  proc.on('error',error=>{proc.launchError=error;});
  const devtools=await eventually(async()=>{
    if(proc.launchError)throw proc.launchError;
    return (await readFile(join(profile,'DevToolsActivePort'),'utf8')).split(/\s+/)[0];
  });
  const [page]=await eventually(async()=>{const r=await fetch('http://127.0.0.1:'+devtools+'/json/list');
    return (await r.json()).filter(row=>row.type==='page');});
  assert.ok(page?.webSocketDebuggerUrl);
  debug=new WebSocket(page.webSocketDebuggerUrl);
  await once(debug,'open');
  let sequence=0;
  const callbacks=new Map();
  debug.addEventListener('message',({data})=>{
    const m=JSON.parse(data);const done=callbacks.get(m.id);if(done){callbacks.delete(m.id);done(m);}
  });
  function cmd(method,params={}){
    return new Promise((resolve,reject)=>{const id=++sequence;
      const timeout=setTimeout(()=>{callbacks.delete(id);reject(new Error('Chrome command timeout: '+method));},6000);
      callbacks.set(id,message=>{clearTimeout(timeout);if(message.error)reject(new Error(message.error.message));else resolve(message.result);});
      debug.send(JSON.stringify({id,method,params}));
    });
  }
  const width=teacher?(process.argv.includes('--narrow')?390:1152):process.argv.includes('--narrow')?320:390;
  await cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:!teacher||process.argv.includes('--narrow')});
  await cmd('Page.navigate',{url:'http://127.0.0.1:'+port+'/__matching_fixture'});
  if(resultSheet){
    await cmd('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    for(const phase of ['up','down']){
      const at=await eventually(async()=>{const v=await cmd('Runtime.evaluate',{expression:"document.body.dataset.failure?{error:document.body.dataset.failure}:document.body.dataset.gesture==='"+phase+"'?(()=>{const b=document.querySelector('.student-result-handle').getBoundingClientRect();const h=document.querySelector('.student-result-sheet').getBoundingClientRect().height;return {x:b.x+30,y:b.y+b.height/2,h}})():null",returnByValue:true});return v.result.value;});
      assert(!at.error,at.error);const end=phase==='up'?Math.max(4,at.y-85):at.y+140;
      const point={x:at.x,y:at.y};
      await cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
      await cmd('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:at.x,y:at.y+(end-at.y)*.5}]});await sleep(100);
      const mid=await cmd('Runtime.evaluate',{expression:"document.querySelector('.student-result-sheet').getBoundingClientRect().height",returnByValue:true});
      assert(phase==='up'?mid.result.value>at.h+15:mid.result.value<at.h-20,'sheet did not track finger');
      await cmd('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:at.x,y:end}]});await sleep(35);
      await cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      const snap=await cmd('Runtime.evaluate',{expression:"(()=>{const el=document.querySelector('.student-result-sheet');if(!el)return false;el.getBoundingClientRect();return el.getAnimations().some(a=>a.transitionProperty==='height')})()",returnByValue:true});
      assert(snap.result.value,'snap must animate height');
    }
  }
  const result=await eventually(async()=>{
    const x=await cmd('Runtime.evaluate',{expression:'({state:document.body?.dataset.fixture, error:document.body?.dataset.failure, body:document.body?.innerText?.slice(-500)})',returnByValue:true});
    return x.result.value?.state?x.result.value:null;
  },28000);
  assert.equal(result.state,'pass',result.error??result.body);
  console.log(feedback?'Chrome feedback modal '+width+'px: top layer, dismissal and submission passed':resultSheet?'Chrome result sheet '+width+'px: expanded hit area, continuous drag, Telegram swipe lifecycle, lazy reads and closing passed':teacher?'Chrome teacher fixture '+width+'px: guarded assignment, scheduled selection, exact replay and legacy regression passed':
    'Chrome mobile fixture '+width+'px: graph once, independent repeated choices, refresh, submit, timer expiry and ordinary regression passed');
}finally{
  debug?.close();
  if(proc&&proc.exitCode===null&&proc.signalCode===null){
    const closed=once(proc,'close').catch(()=>{});
    proc.kill();
    await closed;
  }
  if(vite)await vite.close();
  assert.equal(await realpath(directory),join(root,local));
  await rm(directory,{recursive:true,force:true,maxRetries:12,retryDelay:100});
}
