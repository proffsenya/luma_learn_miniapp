import createWhisper from './whisper.js';

const sha = '921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f';
const key = '/models/' + sha;
const size = 77704715;
let engine;

async function verified(bytes) {
  if (bytes.byteLength !== size) return false;
  const digest = await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('') === sha;
}

async function model(auth,cacheOnly) {
  let cache;
  try {
    cache = await caches.open('luma-speech-v1');
    const cached = await cache.match(key);
    if (cached) {
      const bytes = await cached.arrayBuffer();
      if (await verified(bytes)) return bytes;
      await cache.delete(key);
    }
  } catch { /* Private WebViews can disable storage. */ }
  if (cacheOnly) throw Error();
  const response = await fetch('/api/speech/model',{headers:{'X-Telegram-Init-Data':auth},redirect:'error'});
  if (!response.ok) throw Error();
  const reader = response.body.getReader();
  const bytes = new Uint8Array(size);
  let offset = 0, last = -1;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    bytes.set(value,offset);
    offset += value.length;
    const percent = Math.floor(100*offset/size);
    if (percent !== last) postMessage({percent});
    last = percent;
  }
  if (offset !== size || !await verified(bytes)) throw Error();
  try { await cache?.put(key,new Response(bytes)); } catch { /* Run in memory. */ }
  return bytes;
}

async function init(auth,cacheOnly) {
  engine = await createWhisper({printErr:()=>{}});
  const bytes = await model(auth,cacheOnly);
  const ptr = engine._malloc(size);
  if (!ptr) throw Error();
  try {
    engine.HEAPU8.set(new Uint8Array(bytes.buffer || bytes),ptr);
    if (!engine._load_model(ptr,size)) throw Error();
  } finally { engine._free(ptr); }
}

function recognize(samples) {
  let count = 0, start = samples.length, end = 0;
  for (let i=0; i<samples.length; i++) {
    if (Math.abs(samples[i]) < 0.008) continue;
    start = Math.min(start,i);
    count++;
    end = i;
  }
  if (count < 250) return '';
  const clip = samples.subarray(Math.max(0,start-4000),end+6000);
  const length = Math.max(17600,clip.length);
  const ptr = engine._malloc(length*4);
  if (!ptr) throw Error();
  try {
    engine.HEAPF32.fill(0,ptr/4,ptr/4+length);
    engine.HEAPF32.set(clip,ptr/4);
    const text = engine._recognize(ptr,length);
    if (!text) throw Error();
    return engine.UTF8ToString(text).replace(/\[[^\]]*\]|\([^)]*\)/g,'').trim().slice(0,300);
  } finally { engine._free(ptr); }
}

self.onmessage = async ({data}) => {
  try {
    if (data.samples) postMessage({text:recognize(data.samples)});
    else { await init(data.auth,data.cacheOnly); postMessage({ready:true}); }
  } catch { postMessage({failed:true}); }
};
