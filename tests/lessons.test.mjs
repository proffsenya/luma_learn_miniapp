import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {isolated,until} from './postgres.mjs';
import {openStore} from '../server/store.mjs';
import {cliService} from '../server/holst-cli.mjs';
import {notifications} from '../server/notifications.mjs';

test('Holst — новые уроки, уведомление, предпросмотр, подтверждение и отмена',async t=>{
  const store=await openStore(await isolated());
  const board=randomUUID(),frame=randomUUID(),user='11';
  const objects=[{kind:'frame',id:frame,text:'26. Relationships'},
    {kind:'sticker',id:randomUUID(),parent:frame,text:'old'}];
  const client={connected:()=>true,waiting:()=>false,close(){},
    async *pages(u,b,{frameId}={}){yield frameId?objects.filter(o=>o.parent===frameId):objects;}};
  const calls=[],sent=[];
  const extract=async source=>{
    calls.push(source.value);
    return Array.from({length:24},(_,i)=>({term:source.value+i,translation:'слово',priority:98-i}));
  };
  const cli=cliService(client,store,null,()=>true,extract);
  t.after(async()=>{cli.close();await store.close();});
  const alerts=notifications(store.db,{send:async(...args)=>{sent.push(args);return {ok:true};}});
  const post=(action,body)=>cli.post(user,action,body);
  await store.user(user,'A');
  await store.user('22','B');
  await alerts.visit(user,'UTC');
  await post('connect',{url:'https://app.holst.so/board/'+board,watch:'on'});
  const check=async()=>{
    await store.db.run('UPDATE lesson_watch SET due=0');
    await cli.tick();
    await alerts.dispatch();
  };
  await check();
  await check();
  assert.deepEqual(calls,[]);
  const sticker=objects.pop();
  await check();
  objects.push(sticker);
  await check();
  assert.deepEqual(calls,[]);
  assert.equal(sent.length,0);
  const second=randomUUID();
  objects.push({id:second,kind:'frame',text:'27. Travel'},{id:randomUUID(),kind:'text',parent:second,text:'travel'});
  await check();
  await check();
  assert.deepEqual(calls,['travel']);
  assert.equal(sent.length,1);
  const state=()=>cli.state(user);
  const {drafts,boards:[{id}]}=await state();
  const draft=drafts[0].draft;
  assert.equal(sent[0][0],user);
  assert.equal(new URL(sent[0][2].inline_keyboard[0][0].web_app.url).searchParams.get('lesson'),draft);
  await assert.rejects(cli.post('22','save',{id:draft,selected:[1]}),{status:409});
  assert.equal((await store.cardsFor(user)).length,0);
  const {cards}=await post('preview',{id:draft});
  assert.equal(cards.length,24);
  assert.equal(cards.filter(c=>c.checked).length,24);
  assert.equal((await post('save',{id:draft,selected:[0,1,1,23]})).added,3);
  await assert.rejects(post('save',{id:draft,selected:[0]}),{status:409});
  const {frames}=await post('frames',{id,history:true});
  await assert.rejects(cli.post('22','snapshot',{id,frame:second}),{status:403});
  await assert.rejects(post('snapshot',{id,frame:randomUUID()}),{status:403});
  assert.equal(frames.find(f=>f.id===second).added,3);
  await post('analyze',{id,frame:second});
  await until(async()=>!(await state()).lessonJob.running);
  assert.equal((await state()).drafts[0].count,21);
  assert.deepEqual(calls,['travel']);
  await post('skip',{id:(await state()).drafts[0].draft});
  const [a,b]=await store.cardsFor(user);
  await store.patch(store.personalDeck(user),a.id,{...a,translation:'правка'});
  await store.review(user,b.id,true,'2026-01-01');
  assert.deepEqual(await post('undo',{id:draft}),{removed:1,kept:2});
  assert.equal((await store.cardsFor(user)).length,2);
  objects[1].text='changed';
  await check();
  assert.deepEqual(calls,['travel','changed']);
  assert.equal(sent.length,2);
  await post('disconnect',{id});
  assert.equal((await state()).drafts.length,0);
  assert.equal((await store.cardsFor(user)).length,2);
});

test('после сбоя повторно оплачивается только незавершённый материал',async t=>{
  const store=await openStore(await isolated());
  const frame=randomUUID(),board=randomUUID(),user='33';
  const objects=[{kind:'frame',id:frame,text:'Lesson'}];
  const calls=[];
  const client={connected:()=>true,waiting:()=>false,close(){},async *pages(){yield objects;}};
  const cli=cliService(client,store,null,()=>true,async ({value})=>{
    calls.push(value);
    if(calls.length===2) throw new Error('offline');
    return [{term:value,translation:'слово'}];
  });
  t.after(async()=>{cli.close();await store.close();});
  await store.user(user,'C');
  await cli.post(user,'connect',{url:'https://app.holst.so/board/'+board,watch:'on'});
  await cli.tick();
  for (const text of ['one','two']) objects.push({kind:'text',id:randomUUID(),text,parent:frame});
  await store.db.run('UPDATE lesson_watch SET due=0');
  await cli.tick();
  assert.equal((await cli.state(user)).drafts.length,0);
  await store.db.run('UPDATE lesson_watch SET due=0');
  await cli.tick();
  assert.deepEqual(calls,['one','two','two']);
  assert.equal((await cli.state(user)).drafts[0].count,2);
});

test('быстрое превью учитывает текст без высоты и не загружает сторонние ссылки',async()=>{
  const {framePreview}=await import('../server/frame-preview.mjs');
  const layout=await framePreview({x:100,y:50,width:1200,height:768},[
    {kind:'text',x:120,y:80,width:400,height:0,text:'Lesson'},
    {kind:'image',x:400,y:90,width:200,height:200,file:{url:'https://example.invalid/photo.png'}}
  ]);
  assert.equal(layout.parts[0].x,20);
  assert.ok(layout.parts[0].height>0);
  assert.equal(layout.images.length,0);
  assert.equal(layout.partial,true);
});

test('кеш списка привязан к подключению, обновление сохраняет новые фреймы',async t=>{
  const store=await openStore(await isolated());
  const board=randomUUID(),user='44';
  const frames=[{kind:'frame',id:randomUUID(),text:'1'}];
  let reads=0;
  const client={connected:()=>true,waiting:()=>false,close(){},async *pages(){reads++;yield frames;}};
  const cli=cliService(client,store,null,()=>true,async()=>[]);
  t.after(async()=>{cli.close();await store.close();});
  await store.user(user,'D');
  await cli.post(user,'connect',{url:'https://app.holst.so/board/'+board});
  const {id}=(await cli.state(user)).boards[0];
  const request={id,history:true,cached:true};
  await assert.rejects(cli.post('other','frames',request),{status:403});
  assert.equal((await cli.post(user,'frames',request)).frames.length,1);
  await store.db.run('UPDATE holst_frame_lists SET updated=0');
  assert.equal((await cli.post(user,'frames',request)).refresh,true);
  assert.equal(reads,1);
  frames.push({kind:'frame',id:randomUUID(),text:'2'});
  await cli.post(user,'frames',{...request,cached:false});
  assert.equal((await cli.post(user,'frames',request)).frames.length,2);
  assert.equal(reads,2);
  await cli.post(user,'disconnect',{id});
  assert.equal(await store.cli.frameList(id),undefined);
});

test('Автопроверка каждые 30 минут сохраняет снимок для чтения фото',async t=>{
  const store=await openStore(await isolated());
  const frame=randomUUID(),board=randomUUID(),user='55';
  const objects=[{kind:'frame',id:randomUUID(),text:'Old'}];
  let retained=false,calls=0;
  const client={connected:()=>true,waiting:()=>false,close(){},
    async *pages(u,b,options={}){yield objects;retained=options.keepSnapshot;},
    async image(){assert.ok(retained);return 'photo';}};
  const cli=cliService(client,store,null,()=>true,async source=>{
    assert.equal(source.value,'photo'); calls++;
    return [{term:'frame',translation:'рамка'}];
  });
  t.after(async()=>{cli.close();await store.close();});
  await store.user(user,'D');
  await cli.post(user,'connect',{url:'https://app.holst.so/board/'+board,watch:'on'});
  await cli.tick();
  const {due}=await store.db.one('SELECT due FROM lesson_watch');
  assert.ok(due-Date.now()>1795000 && due-Date.now()<=1800000);
  objects.push({kind:'frame',id:frame,text:'New'},{kind:'image',parent:frame,id:randomUUID(),file:{url:'https://example.org/p.png'}});
  for(let i=0;i<2;i++){
    await store.db.run('UPDATE lesson_watch SET due=0');
    await cli.tick();
  }
  assert.equal(calls,1);
  assert.equal((await cli.state(user)).drafts[0].count,1);
});

test('Стикеры без перевода и вопросы не попадают в подборку и уведомления',async t=>{
  const store=await openStore(await isolated());
  const frame=randomUUID(),board=randomUUID(),user='77';
  const objects=[{kind:'frame',id:frame,text:'Lesson'}];
  const calls=[];
  const client={connected:()=>true,waiting:()=>false,close(){},async *pages(){yield objects;}};
  const cli=cliService(client,store,null,()=>true,async ({value})=>{
    calls.push(value);
    return value==='introduce\nadvantages' ? [{term:'introduce',translation:'представлять'},{term:'advantages',translation:'преимущества'}] : [];
  });
  t.after(async()=>{cli.close();await store.close();});
  await store.user(user,'E');
  await cli.post(user,'connect',{url:'https://app.holst.so/board/'+board,watch:'on'});
  const check=async()=>{await store.db.run('UPDATE lesson_watch SET due=0');await cli.tick();};
  await check();
  const add=text=>objects.push({kind:'sticker',id:randomUUID(),parent:frame,text});
  add('Would you like to introduce a new school subject? What would it be?\\');
  add('Untranslated');
  await check();
  assert.equal((await cli.state(user)).drafts.length,0);
  assert.equal((await store.db.all('SELECT * FROM deliveries')).length,0);
  add('introduce · advantages');
  await check();
  assert.deepEqual(calls,['Untranslated','introduce\nadvantages']);
  const {draft,count}=(await cli.state(user)).drafts[0];
  assert.equal(count,2);
  const old={term:'raw text',translation:'',manual:true};
  await store.db.run('UPDATE lessons SET candidates=$1::jsonb || candidates',JSON.stringify([old]));
  assert.equal((await cli.state(user)).drafts[0].count,2);
  const {cards}=await cli.post(user,'preview',{id:draft});
  assert.deepEqual(cards.map(c=>[c.index,c.translation]),[[1,'представлять'],[2,'преимущества']]);
  await assert.rejects(cli.post(user,'save',{id:draft,selected:[0]}),{status:409});
  await cli.post(user,'save',{id:draft,selected:[2]});
  assert.equal((await store.cardsFor(user))[0].term,'advantages');
});

test('Превью доступно при обновлении, ссылки скрыты и разделены по пользователям',async t=>{
  const store=await openStore(await isolated());
  const board=randomUUID(),frame=randomUUID(),user='11';
  const address='https://storage-edge.app.holst.so/private';
  let block=false;
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  const client={connected:()=>true,close(){},cachedPreview:()=>JSON.stringify({
    width:200,height:200,parts:[],addresses:[address]}),
    async *pages(){
      if(block){ started.resolve(); await finish.promise; }
      yield [{kind:'frame',id:frame,text:'342'}];
    }};
  const cli=cliService(client,store,null,()=>true,async()=>[]);
  t.after(async()=>{finish.resolve();cli.close();await store.close();});
  await store.user(user,'A');
  await store.user('22','B');
  await cli.post(user,'connect',{url:'https://app.holst.so/board/'+board});
  const [{id}]=await store.cli.list(user);
  await cli.post(user,'frames',{id,cached:true});
  block=true;
  const refresh=cli.post(user,'frames',{id});
  await started.promise;
  const preview=await cli.post(user,'preview-layout',{id,frame});
  assert.equal(preview.count,1);
  assert.ok(!JSON.stringify(preview).includes(address));
  const body={id,frame,version:preview.version,index:0};
  await assert.rejects(cli.post('22','preview-image',body),{status:403});
  assert.deepEqual(await cli.post(user,'preview-image',{...body,index:-1}),{miss:true});
  assert.deepEqual(await cli.post(user,'preview-image',{...body,version:'old'}),{miss:true});
  finish.resolve();
  await refresh;
});

test('Зашифрованное превью переживает перезапуск, отключение очищает его',async t=>{
  const {mkdtemp,readFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {createHash,randomBytes}=await import('node:crypto');
  const {cliClient}=await import('../server/holst-cli.mjs');
  const root=await mkdtemp(join(tmpdir(),'luma-preview-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const key=randomBytes(32),user='11',board=randomUUID(),frame=randomUUID();
  const dir=join(root,createHash('sha256').update(user).digest('hex'));
  const {mkdir}=await import('node:fs/promises');
  await mkdir(dir);
  const open=()=>cliClient(root,'holst',[],key);
  const first=open();
  first.cachePreviews(user,board,new Map([[frame,{kind:'frame',id:frame,x:0,y:0,width:500,height:300}],
    ['note',{kind:'sticker',id:'note',parent:frame,x:20,y:30,width:90,height:90,text:'private phrase'}]]));
  first.close();
  assert.ok(!(await readFile(join(dir,'preview.enc'))).includes('private phrase'));
  const second=open();
  assert.equal(second.cachedPreview(user,randomUUID(),frame),undefined);
  assert.equal(second.cachedPreview('22',board,frame),undefined);
  assert.equal(JSON.parse(second.cachedPreview(user,board,frame)).parts[0].text,'private phrase');
  second.forgetPreviews(user,board);
  assert.equal(second.cachedPreview(user,board,frame),undefined);
  second.close();
});
