import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from './postgres.mjs';

test('HTTP support endpoint is disabled locally and requires the Telegram secret in production mode',async()=>{
  const secret='x'.repeat(48);
  for(const local of [false,true]){
    const app=await createApp({local,botToken:'987:fake',ownerId:'56',supportSecret:secret});
    app.listen(0,'127.0.0.1');
    await once(app,'listening');
    const url='http://127.0.0.1:'+app.address().port+'/api/telegram/support';
    try {
      const post=token=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',
        ...(token ? {'X-Telegram-Bot-Api-Secret-Token':token} : {})},body:'{}'});
      const invalid=await post(null);
      assert.equal(invalid.status,local?404:401);
      const valid=await post(secret);
      assert.equal(valid.status,local?404:200);
      if(!local) assert.deepEqual(await valid.json(),{ok:true});
    } finally {await new Promise((resolve,reject)=>app.close(err=>err?reject(err):resolve()));}
  }
});
