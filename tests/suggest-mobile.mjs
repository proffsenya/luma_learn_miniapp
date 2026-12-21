import {chromium} from 'playwright';
import {createApp} from './postgres.mjs';
import {createDeepSeek} from '../server/deepseek.mjs';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';

test('Подсказки для ручной карточки учитывают последнее слово и не сохраняют его без подтверждения',async t=>{
  const calls=[];
  const gate=Promise.withResolvers();
  const extract=createDeepSeek({apiKey:'fixture',fetchImpl:async(url,request)=>{
    const {messages}=JSON.parse(request.body);
    const term=messages[1].content[0].text;
    calls.push(term);
    if(term==='take') await gate.promise;
    if(term==='offline') throw new Error('offline');
    const cards=[
      {term,translation:term==='take'?'брать':'взлетать',phrasal:true,ipa:'/teɪk ɒf/',example:'The plane took off.'},
      {term,translation:'снимать',phrasal:true,example:'Take off your coat.'},
      {term,translation:'снимать'},{term:'unrelated',translation:'другое слово'},
    ];
    return Response.json({choices:[{message:{content:JSON.stringify({cards})}}]});
  }});
  const app=await createApp({local:true,apiKey:'fixture',extract});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:340,height:720}});
  p.setDefaultTimeout(6000);
  const url='http://127.0.0.1:'+app.address().port;
  await p.route('https://telegram.org/**',r=>r.abort());
  await p.goto(url);
  await p.tap('[data-action=manual]');
  const field=name=>p.locator('dialog [name='+name+']');
  const results=p.locator('.word-suggestions button');
  const started=p.waitForRequest('**/api/suggest');
  await field('term').fill('take');
  await started;
  await field('term').fill('take o');
  await field('term').fill('take off');
  await results.first().waitFor();
  const late=p.waitForResponse('**/api/suggest');
  gate.resolve();
  await late;
  assert.equal(await results.count(),2);
  assert.match(await results.first().innerText(),/взлетать/);
  assert.equal(await field('translation').inputValue(),'');
  await results.first().tap();
  assert.equal(await field('ipa').inputValue(),'/teɪk ɒf/');
  assert.equal(await field('example').inputValue(),'The plane took off.');
  assert.ok(await field('phrasal').isChecked());
  await field('example').fill('I take off my shoes.');
  await results.last().tap();
  assert.equal(await field('translation').inputValue(),'снимать');
  assert.equal(await field('example').inputValue(),'I take off my shoes.');
  assert.equal(await field('ipa').inputValue(),'');
  await field('term').fill('offline');
  await p.getByText(/Подсказки временно/).waitFor();
  assert.equal(await field('translation').inputValue(),'');
  await field('term').fill('take off');
  await results.last().tap();
  assert.deepEqual(calls,['take','take off','offline']);
  const cards=async()=> (await (await p.request.get(url+'/api/state')).json()).cards;
  assert.equal((await cards()).length,0);
  assert.ok(await p.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await p.tap('dialog .primary');
  await p.locator('dialog').waitFor({state:'hidden'});
  assert.equal((await cards())[0].translation,'снимать');
});

test('Подсказки ограничены по частоте и требуют входа',async t=>{
  const remote=await createApp({botToken:'test',apiKey:'fixture',extract:()=>[]});
  const local=await createApp({local:true,apiKey:'fixture',extract:()=>[]});
  for(const server of [remote,local]){
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>server.close());
  }
  async function ask(server,term){
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/suggest',
      {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({term})});
    await res.text();
    return res.status;
  }
  assert.equal(await ask(remote,'hello'),401);
  assert.equal(await ask(local,'привет'),400);
  for(let i=0;i<20;i++) assert.equal(await ask(local,'word'+i),200);
  assert.equal(await ask(local,'word20'),429);
  assert.equal(await ask(local,'word1'),200);
});
