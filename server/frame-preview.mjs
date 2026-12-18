import {imageUrl} from './deepseek.mjs';

// Only accept storage paths returned by Holst for the authenticated frame.
// Never forward cookies, session data or arbitrary board links.
async function asset(address,signal) {
  const url=new URL(address);
  if(url.origin!=='https://storage-edge.app.holst.so'||url.username||url.password) return null;
  const response=await fetch(url,{redirect:'error',signal});
  const max=3*1024*1024;
  if(!response.ok || +response.headers.get('content-length')>max) {
    await response.body?.cancel();
    return null;
  }
  let size=0;
  const chunks=[];
  for await (const chunk of response.body) {
    size+=chunk.length;
    if(size>max) return null;
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks);
  const type=({255:'jpeg',137:'png',71:'gif',82:'webp'})[bytes[0]];
  return imageUrl('data:image/'+type+';base64,'+bytes.toString('base64'));
}

// Shared requests only within the same private board. Bound both downloads and cache.
export function previewAssets() {
  const cache=new Map(), running=new Map();
  let bytes=0;
  return async (scope,url)=>{
    const key=JSON.stringify([scope,url]);
    const hit=cache.get(key);
    if(hit && hit.until>Date.now()) return hit.image;
    if(running.has(key)) return running.get(key);
    if(running.size>=16) return null;
    const task=asset(url,AbortSignal.timeout(6000)).catch(()=>null);
    running.set(key,task);
    const image=await task;
    running.delete(key);
    if(image) {
      bytes+=image.length-(hit?.image.length||0)*(cache.has(key)?1:0);
      cache.set(key,{image,until:Date.now()+600000});
      while(bytes>16*1024*1024 || cache.size>256) {
        const first=cache.keys().next().value;
        bytes-=cache.get(first).image.length;
        cache.delete(first);
      }
    }
    return image;
  };
}

export function frameLayout(frame,objects) {
  if(!(frame?.width>0 && frame.height>0)) return null;
  const urls=new Map();
  const parts=[];
  let partial=false;
  for(const obj of objects.slice().sort((a,b)=>a.z_index-b.z_index)) {
    const {x,y,width,kind}=obj;
    let height=obj.height;
    // Holst leaves height null for auto-sized text. Estimate wrapped lines
    // without changing the original object used for vocabulary extraction.
    if(kind==='text' && obj.text && width>0 && !(height>0)) {
      const columns=Math.max(1,Math.floor(width/7));
      const lines=obj.text.split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(line.length/columns)),0);
      height=Math.min(frame.height,lines*16);
      partial=true;
    }
    if(kind==='group'||!(width>0 && height>0)) continue;
    const part={x:x-frame.x,y:y-frame.y,width,height,kind};
    if(kind==='image' && obj.file?.url) {
      const url=obj.file.url;
      if(!urls.has(url)) urls.set(url,urls.size);
      part.asset=urls.get(url);
    } else if(['sticker','text','shape','file'].includes(kind)) {
      part.text=(obj.text||obj.file?.name||'').slice(0,2000);
      if(/^#[a-f0-9]{6}$/i.test(obj.color)) part.color=obj.color;
    } else { partial=true; continue; }
    parts.push(part);
  }
  if(!parts.length || parts.length>400 || urls.size>12) return null;
  return {width:frame.width,height:frame.height,parts,partial,addresses:[...urls.keys()]};
}

export async function framePreview(frame,objects) {
  const layout=frameLayout(frame,objects);
  if(!layout) return null;
  const {parts,partial,addresses}=layout;
  const urls=new Map(addresses.map((url,i)=>[url,i]));
  const signal=AbortSignal.timeout(4500);
  const images=[];
  let bytes=0;
  const queue=urls.entries();
  async function worker() {
    for(const [url,key] of queue) {
      if(signal.aborted || bytes>6000000) break;
      const data=await asset(url,signal).catch(()=>null);
      if(data && bytes+data.length<=8000000) {
        bytes+=data.length;
        images[key]=data;
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(4,urls.size)},worker));
  if(urls.size && !images.length && !parts.some(p=>p.text)) return null;
  return {width:frame.width,height:frame.height,parts,images,partial:partial||images.filter(Boolean).length<urls.size};
}
