import {createHmac} from 'node:crypto';
import {chromium} from 'playwright';
import {createApp} from './postgres.mjs';
import {localSpeech} from '../server/voice.mjs';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';

test('Телефон, кеш модели и явное переключение на сервер', {skip:!process.env.LUMA_TEST_WAV}, async t=>{
  const botToken='123:fake';
  const fields=new URLSearchParams({auth_date:Math.floor(Date.now()/1000),user:JSON.stringify({id:42,first_name:'Test'})});
  const key=createHmac('sha256','WebAppData').update(botToken).digest();
  fields.set('hash',createHmac('sha256',key).update([...fields].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));
  const app = await createApp({botToken,speech:localSpeech(),send:async()=>{}});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const url='http://127.0.0.1:'+app.address().port;
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+process.env.LUMA_TEST_WAV]});
  t.after(()=>browser.close());
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:360,height:740}});
  p.setDefaultTimeout(25000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',msg=>{if(msg.type()==='error') console.log(msg.text().slice(0,200));});
  await p.route('https://telegram.org/**',r=>r.fulfill({body:"",contentType:"application/javascript"}));
  const tap=a=>p.tap('[data-action="'+a+'"]');
  let downloads=0,uploads=0;
  p.on('request',req=>{
    if(req.url()===url+'/api/speech/model') downloads++;
    if(req.url()===url+'/api/speech') uploads++;
  });
  assert.equal((await p.request.get(url+'/api/speech/model')).status(),401);
  await p.addInitScript(initData=>{
    window.Telegram={WebApp:{initData,isVersionAtLeast:()=>false,onEvent(){},ready(){},expand(){}}};
  },fields.toString());
  await p.request.post(url+'/api/cards',{headers:{'X-Telegram-Init-Data':fields.toString()},data:{term:'figure out',translation:'разобраться'}});
  async function prepare(){
    await p.goto(url);
    await tap('nav-practice');
    await tap('review-voice');
    if(!downloads) await tap('voice-download');
    await p.locator('.voice [role=status]').filter({hasText:/На распознавание на устройстве/}).waitFor();
    assert.equal(await p.locator('dialog[open]').count(),0);
    assert.match(await p.innerText('[role=status]'),/на устройстве/);
    assert.equal(downloads,1);
  }
  async function speak(){
    await tap('voice-start');
    await p.waitForSelector('[data-action=voice-done]');
    await p.waitForTimeout(1650);
    await tap('voice-done');
    await p.waitForSelector('[data-action=voice-start]');
    const status=await p.innerText('[role=status]');
    console.log(status);
    assert.match(status,/figure out/i);
  }
  await prepare();
  await speak();
  assert.equal(uploads,0);
  await prepare();
  await tap('voice-engine');
  await speak();
  assert.equal(uploads,1);
  assert.deepEqual(errors,[]);
});

test('Автопереход при сбое модели, отмена, запрет отправки и таймер', {skip:!process.env.LUMA_TEST_WAV},async t=>{
  let uploads=0;
  const app=await createApp({local:true,speech:async ({audio})=>{
    assert.ok(audio.length>1000);
    uploads++;
    return {text:'figure out'};
  }});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const url='http://127.0.0.1:'+app.address().port;
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+process.env.LUMA_TEST_WAV]});
  t.after(()=>browser.close());
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:360,height:740}});
  p.setDefaultTimeout(16000);
  await p.route('https://telegram.org/**',r=>r.fulfill({body:"",contentType:"application/javascript"}));
  await p.request.post(url+'/api/cards',{data:{term:'figure out',translation:'разобраться'}});
  await p.addInitScript(()=>{
    window.Worker=class {
      postMessage({samples}){
        const action=location.search.slice(1);
        if(!samples && action==='downloading') {
          this.onmessage({data:{percent:42}});
          window.finishModel=()=>this.onmessage({data:{ready:true}});
          return;
        }
        if(samples && action==='hang') return;
        const data=samples ? (action==='silent'?{text:''}:{failed:true}) : action==='load'?{failed:true}:{ready:true};
        setTimeout(()=>this.onmessage({data}),10);
      }
      terminate(){}
    };
    if(location.search==='?deny') navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('denied','NotAllowedError')};
  });
  const tap=a=>p.tap('[data-action="'+a+'"]');
  const status=()=>p.innerText('[role=status]');
  async function start(mode){
    await p.goto(url+'/?'+mode);
    await tap('nav-practice');
    await tap('review-voice');
    await tap('voice-download');
    await p.waitForSelector('[data-model-progress]',{state:'detached'});
    await p.waitForSelector('[data-action=voice-start]');
  }
  async function record(){
    await tap('voice-start');
    await p.waitForSelector('[data-action=voice-done]');
    await p.waitForTimeout(550);
    await tap('voice-done');
  }
  await start('load');
  assert.match(await status(),/Переключились на сервер/);
  await start('deny');
  await tap('voice-start');
  await p.waitForSelector('[data-action=voice-start]');
  assert.match(await status(),/доступ к микрофону/);
  await start('hang');
  await record();
  await tap('voice-stop');
  await p.waitForTimeout(150);
  assert.ok(await p.isChecked('#voice-fallback'));
  await start('silent');
  await record();
  await p.waitForSelector('[data-action=voice-start]');
  assert.match(await status(),/расслышать/);
  await start('error');
  await p.uncheck('#voice-fallback');
  await record();
  await p.waitForSelector('[data-action=voice-start]');
  assert.match(await status(),/Не удалось распознать/);
  assert.equal(uploads,0);
  for (const mode of ['error','hang']){
    await start(mode);
    await record();
    await p.waitForSelector('[data-action=voice-start]');
    assert.match(await status(),/Ответ распознал сервер/);
    assert.equal(uploads,mode==='error'?1:2);
  }
  await p.goto(url+'/?downloading');
  await tap('nav-practice');
  await tap('review-voice');
  assert.match(await p.innerText('dialog[open]'),/78 МБ/);
  await tap('voice-download');
  assert.equal(await p.locator('[data-model-progress]').getAttribute('value'),'42');
  await p.uncheck('#voice-fallback');
  assert.equal(await p.locator('[data-action=voice-start]').count(),0);
  await p.check('#voice-fallback');
  await record();
  await p.waitForSelector('.feedback');
  assert.equal(uploads,3);
  await p.evaluate(()=>window.finishModel());
  await p.waitForSelector('[data-model-progress]',{state:'detached'});
  assert.match(await status(),/figure out/i);
});
