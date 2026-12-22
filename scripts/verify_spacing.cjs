'use strict';
// Node 22. Run node scripts/verify_spacing.cjs [--out <external directory>].
// Reuse only the sibling Planner launch helper (shared seat, temporary profile, loopback proxy).
// This never runs Planner's suite or loads its pages.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { launch, sleep } = require('../../command/scripts/verify_planner_layout.cjs');
const spec = require('./pwa-spacing.json');
const file = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const html = file('index.html');
const build = file('sw.js').match(/ubp-pwa-v([\d.]+)/)[1];
const out = process.argv.includes('--out') ? path.resolve(process.argv[process.argv.indexOf('--out')+1]) : null;
if (out) fs.mkdirSync(out, {recursive:true});
const cases = [
  [844,390,0,21,47], [390,844,47,34], [390,844,47,0], [390,844,0,34], [390,844,59,34], [375,667,20,0],
  [430,932,59,34], [820,1180,24,20], [390,844,0,0,0,'browser'],
  [1280,800,0,0,0,'browser'], [390,844,47,34,0,'legacy']
];
async function serve() {
  const srv = http.createServer((req,res) => {
    const route=req.url.split('?')[0];
    if (req.headers.host !== '127.0.0.1:'+srv.address().port || req.method!=='GET' ||
        !/^\/(installed|browser|legacy)$/.test(route)) return res.writeHead(404).end();
    // Exercise the same WebKit feature guards as the installed layout suite.
    const page = route==='/browser' ? html : html
      .replaceAll('(-webkit-touch-callout: none)','(display: block)')
      .replaceAll('@media (display-mode: standalone)','@media all')
      .replaceAll('(color: contrast-color(black))',route==='/legacy'?'(display: invalid)':'(display: block)');
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'"});
    res.end(page);
  });
  srv.on('connect', (_,socket)=>socket.destroy());
  await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
  return {srv,port:srv.address().port};
}
function seed(spec, theme, mode) {
  window.__MFG_HEADLESS_TEST = true;
  delete Navigator.prototype.serviceWorker;
  Object.defineProperty(navigator,'standalone',{value:mode!=='browser'});
  Object.defineProperty(navigator,'clipboard',{value:{}});
  const NativeDate = Date, start = NativeDate.now();
  window.Date = class extends NativeDate {
    static now(){return NativeDate.parse(spec.now) + NativeDate.now() - start}
    constructor(...args){super(...(args.length ? args : [window.Date.now()]))}
  };
  // Connected cases use the shared synthetic store. Offline cases exercise the
  // native fetch rejection under both CSP and the browser's external URL block.
  const fetchLocal=window.fetch.bind(window);
  const pending=new Promise(resolve=>{window.releaseRead=resolve});
  window.fetch=async (url,opts)=>{
    const mock=spec.mocks.find(m=>m.url===url);
    if(!mock) throw new TypeError('No fixture for request');
    window.storeRead=true;
    if(location.search==='?late') await pending;
    if(location.search){
      try{return await fetchLocal(url,opts)}
      catch(e){window.storeFailed=true;throw e}
    }
    return Response.json(mock.json);
  };
  window.open = ()=>null;
  window.Notification = class {static permission='denied'};
  localStorage.clear();
  sessionStorage.clear();
  Object.assign(localStorage,spec.localStorage,spec.themes[theme].localStorage);
  Object.assign(sessionStorage,spec.sessionStorage);
}
async function measure(screen, device) {
  const {width,height,top,bottom,left,right,mode,theme} = device;
  const $ = s=>document.querySelector(s);
  const rect = e=>e.getBoundingClientRect().toJSON();
  const frames = ()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const check = (test,msg)=>{if(!test) failures.push(msg)};
  const failures = [];
  await document.fonts.ready;
  await frames();
  const probe = document.createElement('div');
  probe.style.cssText='position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.append(probe);
  const insets = ['Top','Right','Bottom','Left'].map(k=>parseFloat(getComputedStyle(probe)['padding'+k]));
  probe.remove();
  check(insets.join()===[top,right,bottom,left].join(),'insets');
  check(innerWidth===width && innerHeight===height,'viewport');
  const root=document.documentElement;
  check(root.dataset.theme===theme && root.classList.contains('ios-standalone')===(mode!=='browser'),'mode/theme');
  check($('meta[name=apple-mobile-web-app-status-bar-style]').content==='default','new icon');
  const surface=$('.pwa-status-bar-surface');
  check(getComputedStyle(surface).display===(mode==='browser'?'none':'block'),'WebKit guard');
  const page=screen.scroller==='page', short=screen.kind==='short';
  const scroll=page?document.scrollingElement:$(screen.scroller);
  if(!screen.keepPosition) scroll.scrollTo({top:scroll.scrollHeight,behavior:'instant'});
  await frames();
  const item=$(screen.last), last=rect(item), header=rect($('header.top')), first=rect($('#notifbtn'));
  const tabs=$('nav.tabs:not([hidden])'), rest=$('#restbar:not([hidden])');
  const dock=tabs&&rect(tabs), timer=rest&&rect(rest);
  const fixed=tabs&&getComputedStyle(tabs).position==='fixed';
  const headerColor=getComputedStyle($('header.top')).backgroundColor;
  const expected=theme==='dark'||mode==='legacy'?'rgb(18, 22, 24)':'rgb(241, 243, 239)';
  check(headerColor===expected,'header colour');
  check($('meta[name=theme-color]').content.toUpperCase()===(theme==='dark'?'#121618':'#F1F3EF'),'theme colour');
  if(mode!=='browser') {
    check(getComputedStyle(document.body,'::before').backgroundColor===expected,'clock colour');
    check(root.style.getPropertyValue('--fit-screen')===(top?'':height+'px'),'installed height');
  }
  check(first.top>=top && first.top-top<=(top?23:13),'header excess '+(first.top-top));
  check(root.scrollWidth<=width && scroll.scrollWidth<=scroll.clientWidth,'width');
  check(Math.abs(scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop)<=1,'not at end');
  const notice=$('#toast:not([hidden])');
  check(window.storeRead && !!window.storeFailed===!!screen.offline,'store response');
  check(!!notice===!!screen.notice && !$('#fitnessAuthGate:not([hidden])'),'unexpected overlay');
  if(notice) check(notice.innerText.startsWith('No connection.') &&
    rect(notice).bottom<=(timer?.top??(fixed?dock.top:height-bottom))-7,'offline notice');
  const bars=screen.blocking.map(selector=>$(selector));
  const edge=Math.min(height-bottom,rect(scroll===document.scrollingElement?document.body:scroll).bottom,...bars.filter(e=>getComputedStyle(e).position!=='sticky').map(e=>rect(e).top));
  const gap=edge-last.bottom;
  const above=page?Math.max(header.bottom,dock&&!fixed?dock.bottom:0,$('.hud')?rect($('.hud')).bottom:0):rect(scroll).top;
  check(last.top>=above-1 && last.bottom<=edge+1 && last.left>=left && last.right<=width-right,'item bounds '+[last.top,above,last.bottom,edge]);
  check(item.contains(document.elementFromPoint(last.left+last.width/2,last.bottom-4)),'last item blocked');
  if(short) check(scroll.scrollHeight===scroll.clientHeight,'short scroll '+(scroll.scrollHeight-scroll.clientHeight));
  else check(scroll.scrollTop>0 && gap>=15 && gap<=25,'end gap '+gap);
  check(!!rest===(screen.kind==='overlay'),'timer visibility');
  if(tabs){
    const buttons=Array.from(tabs.querySelectorAll('button'),rect);
    check(buttons.length===6 && !!fixed===(width<760),'tab mode');
    if(fixed) check(dock.bottom===height && dock.height<=bottom+Math.max(...buttons.map(b=>b.height))+16,'dock');
    else check(Math.abs(dock.top-header.bottom)<=1 && getComputedStyle(tabs).paddingBottom==='0px','sticky tabs');
    if(timer) check(Math.abs((fixed?dock.top:height-bottom)-timer.bottom-8)<1,'timer separation');
  }
  const controls=Array.from(document.querySelectorAll(screen.controls));
  for(const selector of screen.controls.split(',')) check(!!$(selector),'missing '+selector);
  check(controls.length>0,'controls missing');
  for(const el of controls){
    const r=rect(el);
    check(r.width>=44 && r.height>=44 && r.top>=top && r.bottom<=height-bottom &&
      r.left>=left && r.right<=width-right && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
      'control '+(el.id||el.innerText)+' '+[r.x,r.y,r.width,r.height]);
  }
  const inner=Math.max(...Array.from(item.children,c=>rect(c).bottom));
  return {id:screen.id,build:$('[data-product-build]').dataset.productBuild,header,first,dock,timer,headerColor,
    last,gap,notice:notice&&rect(notice),storeFailed:!!window.storeFailed,innerGap:edge-inner,scroll:scroll.scrollTop,controlCount:controls.length,failures};
}
async function test({cdp,base}, device, results) {
  const {browserContextId}=await cdp.send('Target.createBrowserContext');
  try {
    const {targetId}=await cdp.send('Target.createTarget',{browserContextId,url:'about:blank'});
    const {sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:true});
    const S=(method,params)=>cdp.send(method,params,sessionId);
    const errors=[];
    cdp.handlers.push(m=>{if(m.sessionId===sessionId && m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description)});
    const ev=async expression=>{
      const r=await S('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
      if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
      return r.result.value;
    };
    const wait=async expr=>{
      for(let i=0;i<240;i++){if(await ev(expr))return;await sleep(25)}
      throw Error('Timeout '+expr+' '+errors);
    };
    const {width,height,top,bottom,left,right,mode,theme}=device;
    await S('Runtime.enable'); await S('Page.enable'); await S('Network.enable');
    await S('Network.setBlockedURLs',{urls:['https://*','ws://*','wss://*']});
    await S('Emulation.setTimezoneOverride',{timezoneId:'Asia/Beirut'});
    await S('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<1100});
    await S('Emulation.setSafeAreaInsetsOverride',{insets:{top,bottom,left,right}});
    const j=JSON.stringify;
    await S('Page.addScriptToEvaluateOnNewDocument',{source:'('+seed+')('+j(spec)+','+j(theme)+','+j(mode)+')'});
    const offlineCases=mode==='installed' && top===47 && theme==='light'
      ? spec.screens.filter(s=>['library','session','rest'].includes(s.id)).map(s=>({...s,offline:true})) : [];
    for(const screen of [...spec.screens,...offlineCases]){
      const late=screen.offline && screen.id==='library';
      await S('Page.navigate',{url:base+'/'+mode+(late?'?late':screen.offline?'?offline':'')});
      await sleep(40);
      await wait('document.readyState==="complete" && !!document.querySelector("#who:not([hidden])")');
      for(const step of screen.steps){
        if(step.eval) await ev(step.eval);
        else {
          const target='document.querySelector('+j(step.wait||step.click)+')';
          await wait('!!'+target+'?.getClientRects().length');
          if(step.click) await ev(target+'.click()');
        }
      }
      const capture=async (s,view=device)=>{
        const r=await ev('('+measure+')('+j(s)+','+j(view)+')');
        assert.equal(r.build,build);
        const png=[mode,view.width,view.height,view.top,view.bottom,theme,s.id].join('-')+'.png';
        if(out) fs.writeFileSync(path.join(out,png),Buffer.from((await S('Page.captureScreenshot')).data,'base64'));
        if(r.failures.length) console.error(png,r.failures.join(' / '));
        results.push({device:view,png,...r});
      };
      if(screen.offline){
        if(late){
          await ev('window.scrollTo(0,document.scrollingElement.scrollHeight); window.releaseRead()');
        }
        await wait('window.storeFailed && !document.querySelector("#toast").hidden');
        await capture({...screen,id:'offline-'+screen.id,blocking:[...screen.blocking,'#toast'],notice:true,keepPosition:late});
        if(late){
          await wait('document.querySelector("#toast").hidden');
          await capture({...screen,id:'offline-cleared',keepPosition:true});
        }
        continue;
      }
      await capture(screen);
      if(screen.id==='rest'){
        if(mode==='installed' && top===47 && theme==='light'){
          const library=spec.screens.find(s=>s.id==='library');
          const active={...library,id:'library-rest',kind:'overlay',blocking:screen.blocking,controls:library.controls+', #restbar button'};
          await ev('document.querySelector("nav [data-tab=library]").click()');
          // The app shows a temporary notice when the user leaves a workout.
          await wait('document.querySelector("#toast").hidden');
          await capture(active);
          if(bottom===34){
            const landscape={...device,width:844,height:390,top:0,bottom:21,left:47,right:47};
            for(const v of [landscape,device]){
              await S('Emulation.setDeviceMetricsOverride',{width:v.width,height:v.height,deviceScaleFactor:1,mobile:true});
              await S('Emulation.setSafeAreaInsetsOverride',{insets:{top:v.top,bottom:v.bottom,left:v.left,right:v.right}});
              await capture({...active,id:'rotated-rest'},v);
            }
          }
          await ev('document.querySelector("nav [data-tab=log]").click()');
        }
        await ev('document.querySelector("[data-act=restskip]").click()');
        await capture({...spec.screens.find(s=>s.id==='session'),id:'after-skip'});
      }
    }
    assert.deepEqual(errors,[]);
  } finally {await cdp.send('Target.disposeBrowserContext',{browserContextId})}
}
(async()=>{
  const browser=await launch('fitness-spacing',{serve,localOnly:true});
  const results=[];
  try{
    const version=(await browser.cdp.send('Browser.getVersion')).product;
    for(const [width,height,top,bottom,left=0,mode='installed'] of cases){
      for(const theme of ['light','dark']){
        await test(browser,{width,height,top,bottom,left,right:left,mode,theme},results);
        if(out)fs.writeFileSync(path.join(out,'measurements.json'),JSON.stringify({version,results},null,2));
      }
    }
    assert.equal(results.length, cases.length*2*(spec.screens.length+1)+4+8);
    for(const r of results.filter(r=>r.device.width===390&&r.device.top===47&&r.device.mode==='installed'&&r.device.bottom===34&&!['picker','rotated-rest'].includes(r.id))){
      const peer=results.find(p=>p.id===r.id&&p.device.theme===r.device.theme&&p.device.top===47&&p.device.bottom===0);
      assert.ok(Math.abs(r.gap-peer.gap)<=1,r.png+' repeated inset');
    }
    for(const r of results.filter(x=>x.device.mode==='installed' && x.device.top===47 && x.device.bottom===34 && x.device.theme==='light' && x.id!=='picker')){
      console.log(r.id, 'outer',r.gap,'inner',r.innerGap, r.innerGap>24?'DISCREPANCY':'');
    }
    const failed=results.filter(r=>r.failures.length);
    console.log(version,results.length+' cases, '+failed.length+' failures');
    assert.equal(failed.length,0);
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
