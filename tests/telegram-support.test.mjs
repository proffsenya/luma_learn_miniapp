import test from 'node:test';
import assert from 'node:assert/strict';
import { telegramSupport } from '../server/telegram-support.mjs';

const user=111, owner=222, bot=999, secret='a'.repeat(48);
function scenario(fail = () => {}) {
  const calls=[];
  const svc=telegramSupport({botToken:'999:dummy',ownerId:String(owner),secret,
    call:async(method,body)=>{calls.push({method,...body});fail(method,body);return{message_id:calls.length};},
  });
  const reply=(call,asBot=true)=>({from:{id:bot,is_bot:asBot},text:call.text,caption:call.caption});
  const m=(chat,update_id,content)=>({update_id,message:{chat:{id:chat,type:'private'},from:{id:chat},message_id:update_id,...content}});
  return {calls,svc,reply,m};
}
test('checks secret safely and stays disabled without valid configuration',()=>{
  const {svc}=scenario();
  assert.equal(svc.authorized(secret),true);
  assert.equal(svc.authorized('é'.repeat(48)),false);
  assert.equal(svc.authorized(undefined),false);
  assert.equal(telegramSupport({ownerId:'222',botToken:'999:dummy',secret:'short'}),null);
});
test('deep link opens support; user-to-owner and owner-to-user are private',async()=>{
  const {m,reply,svc,calls}=scenario();
  await svc.update(m(user,1,{text:'/start support'}));
  assert.equal(calls[0].chat_id,String(user));
  assert.equal(calls[0].reply_markup.force_reply,true);
  await svc.update(m(user,2,{text:'Помогите',reply_to_message:reply(calls[0])}));
  assert.equal(calls[1].chat_id,String(owner));
  assert.match(calls[1].text,/Помогите/);
  assert.equal(calls[2].chat_id,String(user));
  await svc.update(m(owner,3,{text:'Уже смотрю',reply_to_message:reply(calls[1])}));
  assert.equal(calls[3].chat_id,String(user));
  assert.match(calls[3].text,/Уже смотрю/);
  await svc.update(m(user,4,{photo:[{file_id:'fake'}],reply_to_message:reply(calls[3])}));
  assert.equal(calls[5].method,'copyMessage');
  assert.equal(calls[5].chat_id,String(owner));
});
test('ignores group, unrelated commands, forged tickets and cross-user replies',async()=>{
  const {m,reply,svc,calls}=scenario();
  await svc.update(m(user,1,{text:'/start'}));
  await svc.update(m(user,2,{text:'/support',chat:{id:-20,type:'group'}}));
  await svc.update(m(user,3,{text:'/support'}));
  await svc.update(m(444,4,{text:'other user',reply_to_message:reply(calls[0])}));
  await svc.update(m(user,5,{text:'manual forgery',reply_to_message:reply(calls[0],false)}));
  await svc.update(m(user,6,{text:'help',reply_to_message:reply(calls[0])}));
  await svc.update(m(444,7,{text:'fake owner',reply_to_message:reply(calls[1])}));
  await svc.update(m(owner,8,{text:'bad tag',reply_to_message:{...reply(calls[1]),text:calls[1].text.replace(':111:',':444:')}}));
  assert.equal(calls.length,3);
});
test('deduplicates concurrent deliveries and does not claim delivery when blocked',async()=>{
  const {m,reply,svc,calls}=scenario((method,body)=>{
    if (body.chat_id===String(owner)) throw Object.assign(new Error('blocked'),{telegramCode:403});
  });
  await svc.update(m(user,1,{text:'/support'}));
  const update=m(user,2,{text:'help',reply_to_message:reply(calls[0])});
  await Promise.all([svc.update(update),svc.update(update)]);
  await svc.update(update);
  assert.equal(calls.length,3);
  assert.match(calls[2].text,/Не удалось/);
});
