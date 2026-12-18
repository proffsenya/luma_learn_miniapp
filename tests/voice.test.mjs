import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {speechPool,localSpeech} from '../server/voice.mjs';

test('Два распознавания, FIFO, ограничение очереди и повторов пользователя',async()=>{
  const run = speechPool(2,2);
  const starts = [], done = [];
  const job = id => run(id,()=>new Promise(resolve=>{starts.push(id);done.push(resolve);}));
  const tasks = [1,2,3,4].map(job);
  assert.deepEqual(starts,[1,2]);
  await assert.rejects(job(5),{status:429});
  done[1]();
  await tasks[1];
  assert.deepEqual(starts,[1,2,3]);
  await assert.rejects(job(1),{status:429});
  await assert.rejects(job(4),{status:429});
  done[0]();
  await tasks[0];
  assert.deepEqual(starts,[1,2,3,4]);
  done[2](); done[3]();
  await Promise.all(tasks);
  await assert.rejects(run(1,()=>{throw Error('fail');}));
  assert.equal(await run(1,()=>true),true);
});

test('Просроченное задание не стартует, слот можно использовать снова',async()=>{
  const run = speechPool(1,1,20);
  const gate = Promise.withResolvers();
  const task = run(1,()=>gate.promise);
  await assert.rejects(run(2,()=>assert.fail()),{status:429});
  gate.resolve();
  await task;
  assert.equal(await run(2,()=>42),42);
});

test('Whisper CLI распознаёт две записи одновременно',{skip:!process.env.LUMA_TEST_WAV},async()=>{
  const wav=readFileSync(process.env.LUMA_TEST_WAV);
  const audio=wav.subarray(wav.indexOf('data')+8).toString('base64');
  const speech=localSpeech();
  const results=await Promise.all([speech({audio},1),speech({audio},2)]);
  for(const r of results) assert.match(r.text,/figure out/i);
});
