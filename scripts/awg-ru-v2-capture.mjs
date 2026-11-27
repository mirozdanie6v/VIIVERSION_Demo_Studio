import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const BASE='https://awgcars.ru/';
const dir=path.resolve(process.env.AWG_DIR||'artifacts/awg-v2');
const mode=process.argv[2]||'preflight';
const narr=JSON.parse(await fs.readFile('examples/awg-ru-v2-narration.json','utf8'));
const SIZE={width:540,height:960};
const imgCache=new Map();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const report={mode,checks:[],screenshots:[],blockedWrites:[],images:[],startedAt:new Date().toISOString()};
await fs.mkdir(dir,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
let context,page,video;
let t0=0,started=0;
const timeline=[];
let plan;
const selector='.auto-grid .auto-car';
const cardSelector=id=>selector+' [data-detail="'+CSSescape(id)+'"]';
function CSSescape(s){return String(s).replace(/\\/g,'\\\\').replace(/"/g,'\\"')}
const shot=async(name)=>{const f=path.join(dir,mode+'-'+name+'.png');await page.screenshot({path:f});report.screenshots.push(path.basename(f));};
function check(name,detail={}){report.checks.push({name,...detail});console.log('PASS',name,JSON.stringify(detail))}
async function contextSetup(record=false){
  context=await browser.newContext({viewport:SIZE,deviceScaleFactor:1,isMobile:true,hasTouch:true,locale:'ru-RU',serviceWorkers:'block',...(record?{recordVideo:{dir:path.join(dir,'raw'),size:SIZE}}:{})});
  await context.route('**/*',async route=>{
    const req=route.request();const url=req.url();
    if(!['GET','HEAD','OPTIONS'].includes(req.method())){report.blockedWrites.push({method:req.method(),path:new URL(url).pathname});return route.abort();}
    if(req.resourceType()!=='image'||!/^https?:/.test(url))return route.continue();
    if(imgCache.has(url))return route.fulfill(imgCache.get(url));
    let last;
    for(let i=0;i<3;i++){
      try{
        const res=await route.fetch({timeout:18000,maxRedirects:5});
        const type=res.headers()['content-type']||'';
        if(!res.ok()||!/^image\//i.test(type))throw Error('HTTP '+res.status()+' '+type);
        const body=await res.body();
        if(body.length<100)throw Error('empty image');
        const result={status:200,headers:res.headers(),body};
        imgCache.set(url,result);
        return await route.fulfill(result);
      }catch(e){last=e;await sleep(300*(i+1))}
    }
    console.warn('IMAGE FETCH FAILED',new URL(url).hostname,String(last));return route.abort();
  });
  // Block all form writes, including Enter submission. Use native validation,
  // then display only the canonical message using the actual form values.
  await context.addInitScript(()=>{
    document.addEventListener('submit',event=>{
      const form=event.target;
      if(!(form instanceof HTMLFormElement)||form.id!=='requestForm')return;
      event.preventDefault();event.stopImmediatePropagation();
      if(!form.checkValidity())return;
      const d=new FormData(form);
      const val=k=>String(d.get(k)||'').trim();
      const lines=[];
      if(Number(val('budget'))>0)lines.push('Бюджет до: $'+new Intl.NumberFormat('en-US',{maximumFractionDigits:0}).format(Number(val('budget'))));
      const years=[val('yearFrom'),val('yearTo')].filter(Boolean);
      if(years.length)lines.push('Год выпуска: '+years.join('–'));
      if(val('mileageMax'))lines.push('Пробег до: '+val('mileageMax')+' км');
      if(val('drive')&&val('drive')!=='Не важно')lines.push('Привод: '+val('drive'));
      if(val('deliveryCity'))lines.push('Город: '+val('deliveryCity'));
      const s=document.createElement('section');
      s.id='awg-v2-telegram';s.style.cssText='position:fixed;inset:0;z-index:2147483647;background:#dce8e3;color:#14212a;font:18px/1.48 system-ui;display:flex;flex-direction:column;box-sizing:border-box;overflow:auto;';
      const h=document.createElement('div');h.style.cssText='background:#fff;display:flex;align-items:center;gap:14px;padding:20px;box-shadow:0 2px 10px #0002;font-size:20px;font-weight:700;';
      const avatar=document.createElement('div');avatar.style.cssText='width:46px;height:46px;border-radius:50%;background:#172d3b;color:white;display:grid;place-items:center;font-size:15px;';avatar.textContent='AM';
      const title=document.createElement('div');title.textContent='Автомир Грузия';const sub=document.createElement('div');sub.style.cssText='font-size:13px;color:#667b86;font-weight:400';sub.textContent='бот';title.append(sub);h.append(avatar,title);
      const label=document.createElement('div');label.style.cssText='margin:20px auto 0;padding:7px 13px;border-radius:16px;background:#ffffffbb;color:#4a6268;font-size:13px;font-weight:600;';label.textContent='ДЕМОНСТРАЦИЯ • НЕ ОТПРАВЛЕНО';
      const bubble=document.createElement('div');bubble.id='awg-v2-message';bubble.style.cssText='margin:38px 22px 0;padding:23px 22px;border-radius:18px 18px 18px 4px;background:white;white-space:pre-wrap;max-width:86%;box-shadow:0 3px 16px #0001;font-size:19px;color:#19292e;overflow-wrap:break-word;';
      bubble.textContent='🚗 AUTO МИР · заявка принята\n\n'+val('model')+'\n'+lines.join('\n')+'\nСтатус: Новый\n\nЗаявка передана менеджеру. Мы сообщим здесь, когда будет готов расчёт, а после оформления заказа — об оплатах и этапах доставки.';
      s.append(h,label,bubble);document.body.append(s);
    },true);
  });
  page=await context.newPage();
  t0=Date.now();
  if(record)video=page.video();
}
async function visibleImages(name,scope='body',minimum=0){
  // Load lazily rendered image nodes before they enter the recorded viewport.
  await page.evaluate(sel=>{document.querySelectorAll(sel+' img').forEach(img=>{if(img.loading==='lazy')img.loading='eager';});},scope);
  const inspect=()=>page.evaluate(sel=>{
    const w=innerWidth,h=innerHeight;
    return [...document.querySelectorAll(sel+' img')].filter(img=>{
      const r=img.getBoundingClientRect(),s=getComputedStyle(img);
      return r.width>=55&&r.height>=45&&r.right>0&&r.left<w&&r.bottom>0&&r.top<h&&s.display!=='none'&&s.visibility!=='hidden'&&!img.closest('[aria-hidden="true"]');
    }).map(img=>({src:img.currentSrc||img.src,ok:img.complete&&img.naturalWidth>=100&&img.naturalHeight>=65,w:img.naturalWidth,h:img.naturalHeight}));
  },scope);
  let rows=[];
  const end=Date.now()+45000;
  while(Date.now()<end){
    rows=await inspect();
    if(rows.length>=minimum&&rows.every(x=>x.ok)){
      await page.evaluate(async sel=>{const items=[...document.querySelectorAll(sel+' img')].filter(x=>x.complete&&x.naturalWidth>0);await Promise.all(items.map(x=>x.decode().catch(()=>{})));},scope);
      check('photos:'+name,{visible:rows.length,decoded:rows.length});
      report.images.push(...rows.map(r=>({scene:name,host:new URL(r.src,BASE).hostname,width:r.w,height:r.h})));
      return;
    }
    await sleep(250);
  }
  throw Error('Photo gate failed '+name+': '+JSON.stringify(rows.map(x=>({host:new URL(x.src,BASE).hostname,ok:x.ok,w:x.w,h:x.h}))));
}
async function preloadGallery(){
  const imgs=page.locator('[data-car-slider] img');
  const count=await imgs.count();
  assert(count>=2,'Selected vehicle lacks a photo gallery');
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-car-slider] img')].every(x=>x.complete&&x.naturalWidth>=100&&x.naturalHeight>=65),{},{timeout:45000});
  const decoded=await page.locator('[data-car-slider] img').evaluateAll(async imgs=>Promise.all(imgs.map(async i=>{try{await i.decode();return true}catch{return false}})));
  assert(decoded.every(Boolean),'Gallery decode failure');
  check('gallery:all loaded',{count});
}
async function scrollDoc(y){
  await page.evaluate(y=>window.scrollTo({top:y,behavior:'smooth'}),y);await sleep(750);
}
async function scrollTo(sel){
  await page.locator(sel).first().evaluate(el=>el.scrollIntoView({behavior:'smooth',block:'center'}));await sleep(750);
}
async function loadedCatalog(){
  await page.locator('#autoSearch').waitFor({timeout:25000});
  await page.locator(selector).first().waitFor({timeout:30000});
}
async function openCatalog(){
  await page.locator('.auto-hero-actions [data-go="catalog"]').click();
  await loadedCatalog();
}
async function catalogIDs(){return page.locator(selector+' [data-detail]').evaluateAll(els=>els.map(e=>e.dataset.detail));}
async function assertRows(name,chosen){
  await page.waitForFunction(({sel,id})=>{const els=[...document.querySelectorAll(sel+' [data-detail]')];return els.length>0&&(!id||els.some(e=>e.dataset.detail===id));},{sel:selector,id:chosen||''},{timeout:12000});
  const ids=await catalogIDs();assert(ids.length>0);if(chosen)assert(ids.includes(chosen),'Chosen car disappeared');
  assert(!(await page.locator('.auto-grid .auto-empty').count()),'Empty catalog');
  check('filter:'+name,{count:ids.length,selected:chosen||null});
  return ids;
}
async function filter(id,value){
  await page.locator(id).selectOption({value});
  assert.equal(await page.locator(id).inputValue(),value,'Filter selection failed');
  await sleep(350);
}
async function findPlan(){
  const ids=await assertRows('unfiltered');
  const records=await page.evaluate(()=>JSON.parse(localStorage.getItem('auto-sale-catalog-v1')||'[]'));
  const byId=new Map(records.map(r=>[String(r.id),r]));
  const options=async id=>page.locator(id+' option').evaluateAll(es=>es.map(e=>e.value));
  const [origins,brands,budgets]=await Promise.all([options('#originFilter'),options('#brandFilter'),options('#budgetFilter')]);
  const candidates=ids.map(id=>byId.get(id)).filter(Boolean).filter(c=>Number(c.price)>0&&brands.includes(c.brand)&&origins.includes(c.origin)&&c.image)
    .map(c=>({id:String(c.id),origin:c.origin,brand:c.brand,budget:Number(c.price)<=35000?'35':Number(c.price)<=45000?'45':'46',model:[c.brand,c.model].join(' '),price:Number(c.price),gallery:1+(c.interiorPhotos?.length||0)+(c.otherPhotos?.length||0)}))
    .filter(c=>budgets.includes(c.budget)).sort((a,b)=>b.gallery-a.gallery);
  assert(candidates.length,'No car supports combined filters');
  // Try a bounded set of real catalog candidates; never manufacture a result.
  for(const candidate of candidates.slice(0,15)){
    try{
      await filter('#originFilter','all');await filter('#brandFilter','all');await filter('#budgetFilter','all');
      await filter('#originFilter',candidate.origin);await assertRows('probe origin',candidate.id);
      await filter('#brandFilter',candidate.brand);await assertRows('probe brand',candidate.id);
      await filter('#budgetFilter',candidate.budget);await assertRows('probe budget',candidate.id);
      await scrollTo(cardSelector(candidate.id));await visibleImages('probe-card',selector,1);
      await page.locator(cardSelector(candidate.id)).click();await page.locator('[data-car-detail-bg]').waitFor({timeout:15000});
      await preloadGallery();
      await page.locator('[data-car-detail-close]').first().click();
      await filter('#originFilter','all');await filter('#brandFilter','all');await filter('#budgetFilter','all');
      check('chosen-live-car',candidate);return candidate;
    }catch(e){
      console.warn('CANDIDATE REJECTED',candidate.id,String(e));
      if(await page.locator('[data-car-detail-bg]').count())await page.locator('[data-car-detail-close]').first().click().catch(()=>{});
    }
  }
  throw Error('No tested car with a fully decoded gallery and nonempty filters');
}
async function brandScreen(kind){
  await page.evaluate(kind=>{
    const old=document.getElementById('awg-brand-screen');old?.remove();
    const e=document.createElement('section');e.id='awg-brand-screen';e.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;padding:55px 44px;box-sizing:border-box;background:linear-gradient(145deg,#101d29,#07111c 62%,#223649);color:#fff;font-family:system-ui;overflow:hidden;';
    const isIntro=kind==='intro';
    const kicker=document.createElement('div');kicker.style.cssText='font-size:16px;letter-spacing:3px;text-transform:uppercase;color:#d3af74;font-weight:700;margin-bottom:26px;';kicker.textContent=isIntro?'Цифровая витрина автомобилей':'Цифровые продукты для бизнеса';
    const title=document.createElement('div');title.style.cssText='font-size:51px;line-height:1.13;letter-spacing:-1.5px;font-weight:720;white-space:pre-line;';title.textContent=isIntro?'Автомир\nГрузия':'VIIVERSION';
    const line=document.createElement('div');line.style.cssText='width:78px;height:3px;background:#d3af74;margin:32px 0;';
    const subtitle=document.createElement('div');subtitle.style.cssText='font-size:25px;line-height:1.4;color:#dbe4eb;max-width:420px;';subtitle.textContent=isIntro?'От выбора автомобиля до заявки':'Создадим такое приложение для вашего бизнеса';
    const foot=document.createElement('div');foot.style.cssText='position:absolute;bottom:74px;left:44px;font-size:20px;color:#d3af74;font-weight:650;';foot.textContent=isIntro?'VIIVERSION':'viiversion.com';
    e.append(kicker,title,line,subtitle,foot);document.body.append(e);
  },kind);
}
async function removeBrand(){await page.evaluate(()=>document.getElementById('awg-brand-screen')?.remove());}
function voiceDuration(id){
  const file=path.join(dir,'voices',id+'.mp3');
  return Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','default=nw=1:nk=1',file],{encoding:'utf8'}).trim());
}
async function scene(id,action,verify){
  await action();
  if(verify)await verify();
  await sleep(180);
  if(mode==='record'){
    const start=(Date.now()-t0)/1000;
    if(!started)started=start;
    const audio=voiceDuration(id);
    assert(audio>0.3&&audio<35,'Unexpected voice duration '+id+': '+audio);
    timeline.push({id,start,voiceDuration:audio,text:narr.find(x=>x.id===id).text});
    await shot(id);
    await sleep(Math.ceil((audio+0.65)*1000));
  }else{await shot(id);}
}
async function runJourney(){
  await page.goto(BASE,{waitUntil:'domcontentloaded',timeout:60000});
  await page.locator('.auto-hero').waitFor({timeout:25000});
  await page.waitForFunction(()=>window.__AUTO_SALE_SERVER__?.online===true&&window.__AUTO_SALE_SERVER__?.initialized===true&&JSON.parse(localStorage.getItem('auto-sale-catalog-v1')||'[]').length>0,{},{timeout:65000});
  await page.evaluate(()=>document.fonts.ready);
  check('live-catalog-sync');
  if(mode==='record'){
    // All assets and the exact candidate were exercised during preflight.
    plan=JSON.parse(await fs.readFile(path.join(dir,'plan.json'),'utf8'));
  }else{
    await openCatalog();plan=await findPlan();await fs.writeFile(path.join(dir,'plan.json'),JSON.stringify(plan,null,2));
    await page.locator('.auto-bottom [data-go="home"]').click();await page.locator('.auto-hero').waitFor();await scrollDoc(0);
  }
  await scene('intro',()=>brandScreen('intro'),()=>page.locator('#awg-brand-screen').waitFor());
  await scene('home',async()=>{await removeBrand();await scrollTo('.auto-purchase-ways');},async()=>{await page.locator('.auto-purchase-choice[data-purchase-origin="США"]').waitFor();await page.locator('.auto-purchase-choice[data-purchase-origin="Грузия"]').waitFor();await visibleImages('home');});
  await scene('catalog',async()=>{await page.locator('.auto-bottom [data-go="catalog"]').click();await loadedCatalog();await scrollTo(selector+' .auto-car-media');},async()=>{await assertRows('catalog',plan.id);await visibleImages('catalog',selector,1);});
  // Scroll to another real card before returning to the filters.
  const count=await page.locator(selector).count();
  if(count>1){await page.locator(selector).nth(1).evaluate(el=>el.scrollIntoView({behavior:'smooth',block:'center'}));await sleep(650);await visibleImages('catalog-second',selector,1);}
  await scene('origin',async()=>{await scrollDoc(0);await filter('#originFilter',plan.origin);},async()=>{await assertRows('origin',plan.id);await visibleImages('origin',selector);});
  await scene('brand',()=>filter('#brandFilter',plan.brand),async()=>{await assertRows('brand',plan.id);await visibleImages('brand',selector);});
  await scene('budget',async()=>{await filter('#budgetFilter',plan.budget);await scrollDoc(0);},async()=>{await assertRows('combined budget',plan.id);await visibleImages('budget',selector);});
  await scene('detail',async()=>{await scrollTo(cardSelector(plan.id));await visibleImages('selected',selector,1);await page.locator(cardSelector(plan.id)).click();await page.locator('[data-car-detail-bg]').waitFor({timeout:15000});await preloadGallery();},async()=>{assert((await page.locator('#car-detail-title').innerText()).includes(plan.brand));await visibleImages('detail','[data-car-detail-bg]',1);});
  await scene('specs',async()=>{await page.locator('[data-car-slide-next]').click();await sleep(600);await visibleImages('gallery-next','[data-car-detail-bg]',1);await scrollTo('.auto-car-detail-primary');},async()=>{await page.locator('.auto-car-detail-primary').waitFor();await visibleImages('specs','[data-car-detail-bg]');});
  await scene('request',async()=>{await page.locator('[data-car-detail-request]').click();await page.locator('#requestForm').waitFor({timeout:15000});},async()=>{
    const model=await page.locator('#requestForm [name=model]').inputValue();assert(model.includes(plan.brand),'Wrong car in request');
    assert.equal(await page.locator('#requestForm [name=carId]').inputValue(),plan.id,'Wrong car ID');
    assert(Number(await page.locator('#requestForm [name=yearFrom]').inputValue())>1900);
    assert(Number(await page.locator('#requestForm [name=yearTo]').inputValue())>1900);
    check('request:prefilled',{model,id:plan.id});
  });
  await scene('form',async()=>{
    const f=page.locator('#requestForm');
    await f.locator('[name=name]').fill('Александр');
    await f.locator('[name=contact]').fill('Демо-контакт');
    if(!(Number(await f.locator('[name=budget]').inputValue())>0)||!(await f.locator('[name=budget]').evaluate(el=>el.checkValidity())))await f.locator('[name=budget]').fill(String(Math.ceil(plan.price/200)*200));
    await f.locator('[name=note]').fill('Хорошая комплектация. Доставка в Москву.');
    await f.locator('[name=transportMode]').selectOption('Доставка под ключ');
    await f.locator('[name=deliveryCity]').fill('Москва');
    await scrollTo('#requestForm button[type=submit]');
  },async()=>{
    const invalid=await page.locator('#requestForm').evaluate(f=>[...f.elements].filter(e=>e.willValidate&&!e.checkValidity()).map(e=>({name:e.name,error:e.validationMessage})));
    assert.deepEqual(invalid,[],'Form native validation failed');check('request:valid');
  });
  await scene('notification',async()=>{await page.locator('#requestForm button[type=submit]').click();await page.locator('#awg-v2-message').waitFor({timeout:8000});},async()=>{
    const t=await page.locator('#awg-v2-message').innerText();
    assert(t.includes('заявка принята')&&t.includes(plan.brand)&&t.includes('Статус: Новый')&&t.includes('Заявка передана менеджеру'));
    const bbox=await page.locator('#awg-v2-message').boundingBox();assert(bbox&&bbox.y+bbox.height<SIZE.height-100,'Message is clipped');
    check('notification:canonical-demo',{simulated:true});
  });
  await scene('outro',()=>brandScreen('outro'),()=>page.locator('#awg-brand-screen').waitFor());
  check('journey:complete');
}
try{
  if(mode==='record'){
    // Repeat the complete dry-run in the same browser process to warm actual
    // image bytes and prove the candidate still exists before recordVideo.
    const fixed=JSON.parse(await fs.readFile(path.join(dir,'plan.json'),'utf8'));
    await contextSetup(false);
    await page.goto(BASE,{waitUntil:'domcontentloaded',timeout:60000});
    await page.locator('.auto-hero').waitFor();
    await page.waitForFunction(()=>window.__AUTO_SALE_SERVER__?.online===true&&window.__AUTO_SALE_SERVER__?.initialized===true,{},{timeout:65000});
    await openCatalog();await assertRows('warmup',fixed.id);
    await filter('#originFilter',fixed.origin);await assertRows('warmup-origin',fixed.id);
    await filter('#brandFilter',fixed.brand);await assertRows('warmup-brand',fixed.id);
    await filter('#budgetFilter',fixed.budget);await assertRows('warmup-budget',fixed.id);
    await scrollTo(cardSelector(fixed.id));await visibleImages('warmup-selected',selector,1);
    await page.locator(cardSelector(fixed.id)).click();await page.locator('[data-car-detail-bg]').waitFor();await preloadGallery();
    await context.close();context=null;
    check('recording authorized by passed preflight and warmed images',{cached:imgCache.size});
  }
  await contextSetup(mode==='record');
  await runJourney();
  const end=(Date.now()-t0)/1000;
  if(mode==='record'){
    await page.close();await context.close();context=null;
    const src=await video.path();await fs.copyFile(src,path.join(dir,'capture.webm'));
    await fs.writeFile(path.join(dir,'timeline.json'),JSON.stringify({start:started,end,segments:timeline,size:SIZE},null,2));
  }else{await context.close();context=null;}
  report.passed=true;
}catch(e){
  report.error=String(e.stack||e);console.error(report.error);
  if(page&&!page.isClosed())await shot('failure').catch(()=>{});
  report.passed=false;process.exitCode=1;
}finally{
  report.finishedAt=new Date().toISOString();
  await fs.writeFile(path.join(dir,mode+'-report.json'),JSON.stringify(report,null,2));
  if(context)await context.close().catch(()=>{});
  await browser.close();
}
