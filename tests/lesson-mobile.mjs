import {createApp} from './postgres.mjs';
import {chromium} from 'playwright';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import test from 'node:test';
const frame=randomUUID(),board=randomUUID(),left=randomUUID();
import assert from 'node:assert/strict';

test('мобильный импорт после повторного открытия Mini App',async t=>{
  const viewed=[];
  let frameReads=0;
  const server=await createApp({local:true,apiKey:'test',holstClient:{
  cachedPreview:(user,b,id)=>id===frame ? JSON.stringify({width:200,height:100,
    addresses:['https://storage-edge.app.holst.so/test'],parts:[{kind:'image',asset:0,x:0,y:0,width:200,height:100}]}) : undefined,
  quickPreview:async(user,b,id)=>{
    viewed.push(id);
    return {width:300,height:180,images:[],partial:true,
      parts:[{kind:'sticker',x:10,y:15,width:120,height:120,text:'Hello world'}]};
  },
  snapshot:async (user,b,id)=>{
    viewed.push(id);
    return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=';
  },
  boardNames:async()=>[{id:board,name:"Уроки <B2>"}],connected:()=>true,waiting:()=>false,close(){},async *pages(u,b,o){
  if(o.framesOnly) frameReads++;
  yield o.framesOnly?[{kind:'frame',id:frame,text:'26. Relationships'},
    {kind:'frame',id:randomUUID(),text:'Frame 327',x:540,y:0},
    {kind:'frame',id:left,text:'Фрейм 327',x:20,y:0},
    {kind:'frame',id:randomUUID(),text:'Фрейм 343'}]:[{id:randomUUID(),text:'get along with\nfamily\nUntranslated',kind:'sticker'}]}},
  extract:async()=>[{term:'get along with',translation:'ладить с кем-либо',priority:98},{term:'family',translation:'семья',priority:50}]});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const browser=await chromium.launch({channel:'chrome',headless:true});
  t.after(()=>browser.close());
  const p=await browser.newPage({viewport:{width:375,height:720}});
  p.setDefaultTimeout(6000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>{errors.push(d.type());return d.dismiss();});
  await p.route('https://**',r=>r.abort());
  await p.goto('http://127.0.0.1:'+server.address().port);
  const click=s=>p.locator(s).first().click();
  await click('[data-action=nav-profile]');
  await p.fill('[name=url]','https://app.holst.so/board/'+board);
  await click('[data-form=holst-connect] button');
  const link=p.locator('.board-id');
  await p.getByText('Уроки <B2>',{exact:true}).waitFor();
  await link.waitFor({state:'visible'});
  assert.ok((await link.innerText()).includes(board));
  assert.equal(await link.getAttribute('href'),'https://app.holst.so/board/'+board);
  assert.ok(await link.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
  await click('[data-action=holst-pick]');
  await p.waitForSelector('.frame-group');
  assert.equal(await p.locator('.frame-list label').first().innerText(),'Фрейм 343');
  assert.equal(frameReads,1);
  await p.fill('input[type=search]','327');
  assert.equal(await p.locator('.frame-group summary').innerText(),'Фрейм 327 · 2 варианта');
  assert.ok(await p.locator('dialog .primary').isDisabled());
  assert.deepEqual(viewed,[]);
  await p.getByRole('button',{name:'Превью, Вариант 1'}).click();
  await p.getByRole('button',{name:'Увеличить превью'}).click();
  assert.deepEqual(viewed,[left]);
  await p.getByRole('button',{name:'Уменьшить превью'}).click();
  await p.getByRole('button',{name:'Следующий вариант'}).click();
  await p.getByRole('button',{name:'Предыдущий вариант'}).click();
  await p.locator('.frame-viewer .primary').click();
  assert.equal(viewed.length,2);
  assert.ok(await p.locator('.frame-list').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.equal(await p.locator('input[name=frame]:checked').inputValue(),left);
  await click('[data-refresh]');
  await p.locator('[data-refresh]:enabled').waitFor();
  assert.equal(frameReads,2);
  assert.equal(await p.locator('input[name=frame]:checked').inputValue(),left);
  assert.equal(await p.locator('input[type=search]').inputValue(),'327');
  const pendingImage=Promise.withResolvers();
  await p.route('**/preview-image',async route=>{
    await pendingImage.promise;
    await route.fulfill({json:{image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII='}});
  });
  await p.fill('input[type=search]','26');
  await p.getByRole('button',{name:/Превью, 26/}).click();
  await p.locator('.snapshot-canvas canvas').waitFor();
  assert.ok(await p.locator('.frame-viewer .primary').isEnabled());
  assert.equal(await p.locator('.snapshot-tools [role=status]').innerText(),'Загружаем картинки…');
  pendingImage.resolve();
  await p.locator('.snapshot-canvas img').waitFor();
  assert.match(await p.locator('.snapshot-canvas img').getAttribute('src'),/^data:image\/jpeg/);
  await p.getByRole('button',{name:'Полный снимок Holst'}).click();
  await p.locator('.snapshot-canvas img[src^="data:image/png"]').waitFor();
  await p.getByRole('button',{name:'Закрыть превью'}).click();
  await click('dialog button.primary');
  await p.getByText('Сними галочки со слов, которые уже знаешь.').waitFor();
  assert.equal(await p.locator('dialog input:checked').count(),2);
  await p.reload();
  await p.getByRole('button',{name:'Добавить 2 слова'}).waitFor();
  const clear=p.getByRole('button',{name:'Снять все галочки'});
  await clear.click();
  assert.equal(await p.locator('dialog input:checked').count(),0);
  assert.ok(await p.locator('dialog button.primary').isDisabled());
  await p.getByRole('button',{name:'Выбрать все'}).click();
  assert.equal(await p.locator('dialog input:checked').count(),2);
  await clear.click();
  assert.ok(await p.locator('[data-manual] input[type=checkbox]').isDisabled());
  await p.fill('[data-term]','corrected');
  await p.fill('[data-translation]','исправленный');
  assert.ok(await p.locator('[data-manual] input[type=checkbox]').isChecked());
  assert.equal(await p.locator('dialog button.primary').innerText(),'Добавить 1 слово');
  await click('[data-action=holst-skip]');
  await p.getByRole('heading',{name:'Пропустить подборку?'}).waitFor();
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#dialog input:checked').count(),1);
  await click('dialog button.primary');
  await p.waitForSelector("dialog",{state:"hidden"}); await click("[data-action=nav-profile]");
  await p.getByText(/Последний импорт.*1 слово/).waitFor();
  const saved=await (await p.request.get(new URL('/api/state',p.url()).href)).json();
  assert.ok(saved.cards.some(c=>c.term==='corrected' && c.translation==='исправленный'));
  await click('[data-action=holst-logout]');
  await p.getByRole('button',{name:'Отмена',exact:true}).click();
  assert.ok(await link.isVisible());
  await click('[data-action=holst-undo]');
  await p.getByRole('button',{name:'Удалить',exact:true}).click();
  await p.waitForSelector('[data-action=holst-undo]',{state:'detached'});
  await click('.board-row summary');
  await click('[data-action=holst-disconnect]');
  assert.ok((await p.locator('dialog').innerText()).includes('Уроки <B2>'));
  await p.getByRole('button',{name:'Отмена'}).click();
  assert.ok(await link.isVisible());
  await click('[data-action=holst-disconnect]');
  await click('dialog .danger');
  await link.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
});
