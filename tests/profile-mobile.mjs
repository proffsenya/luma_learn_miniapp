import {chromium} from 'playwright';
import {createApp} from './postgres.mjs';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';

test('Контакты в профиле открывают поддержку и группу в Telegram и браузере',async t=>{
  const app=await createApp({local:true});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  for(const embedded of [false,true]){
    const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:340,height:700}});
    await p.route('https://telegram.org/**',r=>r.fulfill({body:'',contentType:'application/javascript'}));
    await p.addInitScript(embedded=>{
      window.links=[];
      window.open=url=>window.links.push(['browser',url]);
      if(embedded) window.Telegram={WebApp:{
        initData:'test',isVersionAtLeast:v=>v==='6.1',onEvent(){},ready(){},expand(){},
        openTelegramLink(url){window.links.push(['telegram',url]);}
      }};
    },embedded);
    await p.goto('http://127.0.0.1:'+app.address().port);
    await p.tap('[data-action="nav-profile"]');
    const mode=embedded?'telegram':'browser';
    await p.getByRole('button',{name:/Техподдержка.*@luma_lang_bot/}).tap();
    await p.getByRole('button',{name:/Группа Luma.*@lumalearn/}).tap();
    assert.deepEqual(await p.evaluate(()=>window.links),[
      [mode,'https://t.me/luma_lang_bot?start=support'],[mode,'https://t.me/lumalearn']
    ]);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await p.close();
  }
});

test('Пары на главной сохраняют прокрутку до последнего ответа',async t=>{
  const app=await createApp({local:true});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:360,height:580}});
  const url='http://127.0.0.1:'+app.address().port;
  await p.route('https://telegram.org/**',r=>r.abort());
  for(const [term,translation] of [['one','один'],['two','два'],['three','три']])
    await p.request.post(url+'/api/cards',{data:{term,translation}});
  await p.goto(url);
  await p.waitForSelector('.tiles');
  await p.evaluate(()=>document.querySelector('.pair-game').scrollIntoView({block:'center'}));
  const y=await p.evaluate(()=>scrollY);
  assert.ok(y>0);
  for(let i=1;i<=3;i++){
    await p.tap('.tile[data-value=term][data-id="'+i+'"]');
    await p.tap('.tile[data-value=translation][data-id="'+i+'"]');
    await p.waitForSelector(i===3?'.won-round':'.tile.solved[data-id="'+i+'"]');
    assert.equal(await p.evaluate(()=>scrollY),y);
  }
  assert.match(await p.innerText('.record'),/28\/100 XP/);
  assert.match(await p.innerText('.daily'),/Цель достигнута/);
});

test('Прогресс уровня и суммарный XP отображаются отдельно',async t=>{
  const app=await createApp({local:true});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:320,height:680}});
  await p.route('https://telegram.org/**',r=>r.abort());
  let xp;
  await p.route('**/api/state',async route=>{
    const response=await route.fetch();
    const json=await response.json();
    json.progress.xp=xp;
    await route.fulfill({response,json});
  });
  for(const [total,level,earned,required] of [[250,3,0,200],[449,3,199,200],[450,4,0,250],[1000,6,0,350],[1125,6,125,350]]){
    xp=total;
    await p.goto('http://127.0.0.1:'+app.address().port);
    assert.equal(await p.innerText('.record'),'Ур. '+level+' · '+earned+'/'+required+' XP');
    await p.tap('.record');
    assert.equal(await p.innerText('.level-track strong'),earned+' / '+required+' XP');
    assert.equal((await p.innerText('.level-total strong')).replace(/\s/g,''),total+'XP');
    assert.deepEqual(await p.locator('.levels progress').evaluate(el=>[el.value,el.max]),[earned,required]);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
});

test('Панель владельца показывает переход и общий порог XP отдельно',async t=>{
  const app=await createApp({local:true});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:320,height:680}});
  p.setDefaultTimeout(5000);
  await p.route('https://telegram.org/**',r=>r.abort());
  await p.goto('http://127.0.0.1:'+app.address().port);
  await p.tap('[data-action=nav-profile]');
  await p.tap('[data-action=owner]');
  await p.tap('.owner-levels summary');
  const rows=p.locator('.owner-levels tbody tr');
  assert.equal(await rows.count(),10);
  assert.deepEqual(await rows.nth(3).locator('th,td').allTextContents(),['4','200','450']);
  await p.getByLabel('Номер уровня').fill('100');
  assert.deepEqual((await p.locator('.owner-levels .highlight :is(th,td)').allTextContents()).map(x=>x.replace(/\s/g,'')),['100','5000','252450']);
  await p.tap('.level-controls button:first-child');
  assert.equal(await rows.first().locator('th').innerText(),'81');
  await p.tap('.level-controls button:last-child');
  assert.equal(await rows.first().locator('th').innerText(),'91');
  assert.ok(await p.locator('dialog[open]').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.ok(await p.innerText('[data-template-preview]'));
});

test('Мобильная аналитика меняет период, показатель и день без отправки уведомлений',async t=>{
  const app=await createApp({local:true});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:320,height:700}});
  p.setDefaultTimeout(6000);
  const writes=[];
  p.on('request',r=>{if(r.method()==='POST') writes.push(r.url());});
  await p.route('https://telegram.org/**',r=>r.abort());
  await p.route('**/api/owner/stats',async route=>{
    const response=await route.fetch();
    const json=await response.json();
    const {daily,reports}=json.analytics;
    daily.forEach((row,i)=>Object.assign(row,{tracked:true,active:i+1,registrations:1,returning:i}));
    reports[30].modes=[{mode:'mix',starts:20,users:6,completed:15}];
    reports[30].retention[0]={offset:1,eligible:5,returned:2};
    await route.fulfill({response,json});
  });
  await p.goto('http://127.0.0.1:'+app.address().port);
  await p.tap('[data-action=nav-profile]');
  await p.tap('[data-action=owner]');
  await p.tap('.owner-report > summary');
  assert.equal(await p.locator('.usage-chart button').count(),7);
  await p.tap('[data-period="30"]');
  assert.equal(await p.locator('.usage-chart button').count(),30);
  await p.tap('[data-metric="returning"]');
  await p.tap('[data-day="10"]');
  assert.match(await p.innerText('.usage-caption'),/Вернулись · 10/);
  assert.match(await p.innerText('.retention'),/40%/);
  assert.match(await p.innerText('.mode-stat'),/75%/);
  assert.ok(await p.locator('dialog[open]').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.deepEqual(writes,[]);
});

test('В полночь серия остывает, после цели меняет цвет, после пропуска гаснет',async t=>{
  const app=await createApp({local:true});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:320,height:680},timezoneId:'Asia/Tokyo'});
  p.setDefaultTimeout(5000);
  const url='http://127.0.0.1:'+app.address().port;
  await p.route('https://telegram.org/**',r=>r.abort());
  await p.request.post(url+'/api/cards',{data:{term:'snow',translation:'снег'}});
  let current=6,todayDone=true;
  await p.route('**/api/state',async route=>{
    const response=await route.fetch();
    const json=await response.json();
    Object.assign(json.streak,{current,best:Math.max(6,current),todayDone});
    await route.fulfill({response,json});
  });
  await p.clock.install({time:new Date('2026-06-01T14:59:40Z')});
  await p.clock.pauseAt(new Date('2026-06-01T14:59:50Z'));
  await p.goto(url);
  await p.waitForSelector('[data-fire=red]');
  todayDone=false;
  await p.clock.fastForward(11000);
  await p.waitForSelector('[data-fire=cold] .streak-link .ice-crystal');
  assert.match(await p.innerText('.streak-link'),/6 дней/);
  assert.match(await p.innerText('.streak-details'),/до полуночи/);
  await p.locator('.daily img').evaluate(img=>img.decode());
  assert.equal(await p.locator('.daily img').getAttribute('src'),'/pip-cold.webp');
  await p.clock.resume();
  await p.route('**/api/match',async route=>{
    const response=await route.fetch();
    const json=await response.json();
    current=7;todayDone=true;
    Object.assign(json.streak,{current,best:current,todayDone});
    await route.fulfill({response,json});
  });
  await p.tap('.tile[data-value=term]');
  await p.tap('.tile[data-value=translation]');
  await p.waitForSelector('[data-fire=rose] .won-round');
  assert.equal(await p.locator('.ice-crystal').count(),0);
  assert.equal(await p.locator('.daily img').getAttribute('src'),'/pip.webp');
  for(const [days,color] of [[14,'violet'],[30,'gold'],[100,'mint'],[0,'lost']]){
    current=days;todayDone=days>0;
    await p.reload();
    await p.waitForSelector('[data-fire='+color+']');
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  assert.match(await p.innerText('.streak-details'),/Серия прервалась/);
});

test('Владелец примеряет цвета и состояния панды без изменения настоящей серии',async t=>{
  const app=await createApp({local:true});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:320,height:690}});
  p.setDefaultTimeout(5000);
  const writes=[];
  p.on('request',r=>{if(r.method()!=='GET') writes.push(r.url());});
  await p.route('https://telegram.org/**',r=>r.abort());
  await p.goto('http://127.0.0.1:'+app.address().port);
  await p.tap('[data-action=nav-profile]');
  const actual=await p.innerText('.streak-link');
  await p.tap('[data-action=owner]');
  await p.tap('.owner-streak summary');
  const stage=p.locator('.streak-stage');
  for(const [n,tone] of [[1,'orange'],[3,'red'],[7,'rose'],[14,'violet'],[30,'gold'],[100,'mint']]){
    await p.tap('[data-tier="'+n+'"]');
    assert.equal(await stage.getAttribute('data-fire'),tone);
    assert.equal(await stage.locator('img').getAttribute('src'),'/pip.webp');
  }
  await p.getByLabel('Дней подряд',{exact:true}).fill('29');
  assert.equal(await stage.getAttribute('data-fire'),'violet');
  await p.tap('[data-step="1"]');
  assert.equal(await stage.getAttribute('data-fire'),'gold');
  await p.tap('[data-phase=cold]');
  assert.equal(await stage.locator('.ice-crystal').count(),1);
  assert.equal(await stage.locator('img').getAttribute('src'),'/pip-cold.webp');
  await p.tap('[data-phase=lost]');
  assert.equal(await stage.getAttribute('data-fire'),'lost');
  assert.match(await stage.innerText(),/0 дней/);
  await p.tap('[data-phase=lit]');
  assert.match(await stage.innerText(),/30 дней/);
  assert.equal(await p.innerText('.streak-link'),actual);
  assert.ok(await p.locator('dialog[open]').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.deepEqual(writes,[]);
});

test('Пары реагируют до ответа сети, сохраняются по порядку и восстанавливаются после сбоя',async t=>{
  const app=await createApp({local:true});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:360,height:580}});
  const url='http://127.0.0.1:'+app.address().port;
  await p.route('https://telegram.org/**',r=>r.abort());
  for(const [term,translation] of [['one','один'],['two','два'],['three','три']])
    await p.request.post(url+'/api/cards',{data:{term,translation}});
  const steps=[];
  const gate=Promise.withResolvers();
  let fail=false;
  await p.route('**/api/match',async r=>{
    if(fail) return; // Hold the request until the app aborts it.
    steps.push(r.request().postDataJSON().run.step);
    await gate.promise;
    await r.continue();
  });
  await p.goto(url);
  const pick=async (a,b=a)=>{
    await p.tap('.tile[data-value=term][data-id="'+a+'"]');
    await p.tap('.tile[data-value=translation][data-id="'+b+'"]');
  };
  await pick(1,2);
  await pick(1);
  await pick(2);
  await pick(3);
  assert.equal(await p.locator('.tile.solved').count(),6);
  assert.deepEqual(steps,[0]);
  assert.match(await p.innerText('.pair-game header'),/Сохраняем/);
  gate.resolve();
  await p.waitForSelector('.won-round');
  assert.deepEqual(steps,[0,1,2,3]);
  assert.match(await p.innerText('.won-round'),/28 XP/);
  await p.tap('[data-action=nav-practice]');
  await p.tap('[data-action=review-pairs]');
  await p.tap('[data-action=pair-next]');
  fail=true;
  await pick(1);
  await pick(2);
  assert.equal(await p.locator('.tile.solved').count(),4);
  await p.getByText(/Не удалось подтвердить ответы/).waitFor({timeout:11000});
  assert.equal(await p.locator('.tile:disabled').count(),0);
  fail=false;
  await pick(1);
  await pick(2);
  await pick(3);
  await p.waitForSelector('.won-round');
  assert.deepEqual(steps.slice(-3),[0,1,2]);
});
