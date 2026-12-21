import {chromium} from 'playwright';
import {createApp} from './postgres.mjs';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';

test('Игровые звуки запрашивают playback с первой плитки и восстанавливаются после прерывания',async t=>{
  const app=await createApp({local:true});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:360,height:720}});
  const url='http://127.0.0.1:'+app.address().port;
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://telegram.org/**',r=>r.abort());
  await page.request.post(url+'/api/cards',{data:{term:'play',translation:'играть'}});
  await page.addInitScript(()=>{
    window.sessions=[];
    window.notes=[];
    window.events={};
    window.Telegram={WebApp:{onEvent:(k,f)=>window.events[k]=f,ready(){},expand(){}}};
    Object.defineProperty(navigator,'audioSession',{value:{type:'auto'},configurable:true});
    window.AudioContext=class extends AudioContext {
      constructor(){
        super();
        window.sessions.push(navigator.audioSession.type);
        window.latest=this;
      }
      get state(){return this.interrupted?'interrupted':super.state;}
      createOscillator(){
        window.notes.push(navigator.audioSession.type);
        return super.createOscillator();
      }
    };
  });
  await page.goto(url);
  const mode=()=>page.evaluate(()=>navigator.audioSession.type);
  const tap=side=>page.tap('.tile[data-value='+side+']');
  assert.equal(await mode(),'auto');
  await tap('term');
  assert.deepEqual(await page.evaluate(()=>window.sessions),['playback']);
  assert.deepEqual(await page.evaluate(()=>window.notes),['playback']);
  await page.evaluate(()=>{window.latest.interrupted=true;navigator.audioSession.type='auto';});
  await tap('translation');
  await page.waitForSelector('.won-round');
  assert.deepEqual(await page.evaluate(()=>window.sessions),['playback','playback']);
  assert.ok(await page.evaluate(()=>window.notes.length>=4 && window.notes.every(m=>m==='playback')));
  await page.evaluate(()=>window.events.deactivated());
  assert.equal(await mode(),'auto');
  await page.evaluate(()=>window.events.activated());
  assert.equal(await mode(),'playback');
  await page.evaluate(async()=>{
    const audio=await import('/effects.js');
    audio.recordingEffects(true);
    audio.cue('tap');
  });
  assert.equal(await mode(),'auto');
  await page.evaluate(async()=>{(await import('/effects.js')).recordingEffects(false);});
  assert.equal(await mode(),'playback');
  await page.evaluate(async()=>{
    const audio=await import('/effects.js');
    audio.toggleEffect('sound');
    audio.cue('win');
  });
  assert.equal(await mode(),'auto');
  assert.deepEqual(errors,[]);
});
