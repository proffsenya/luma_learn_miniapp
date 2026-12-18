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
