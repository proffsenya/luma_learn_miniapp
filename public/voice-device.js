let worker, ready = false, idle, cancel;
export const deviceReady = () => ready;
export const supported = () => Boolean(window.Worker && window.WebAssembly && window.crypto?.subtle);

function release() {
  clearTimeout(idle);
  worker?.terminate();
  worker = undefined;
  ready = false;
}
function run(data,timeout,progress) {
  clearTimeout(idle);
  return new Promise((resolve,reject)=>{
    const fail = () => {
      clearTimeout(timer);
      cancel = undefined;
      release();
      reject(new Error('Не удалось запустить распознавание на устройстве.'));
    };
    let timer = setTimeout(fail,timeout);
    cancel = fail;
    try {
      worker ??= new Worker('/voice-worker.js',{type:'module'});
      worker.onerror = worker.onmessageerror = fail;
      worker.onmessage = ({data})=>{
        if (data.failed) return fail();
        if (data.percent !== undefined) {
          clearTimeout(timer);
          timer = setTimeout(fail,timeout);
          return progress?.(data.percent);
        }
        clearTimeout(timer);
        cancel = undefined;
        ready = true;
        idle = setTimeout(release,180000);
        resolve(data.text);
      };
      worker.postMessage(data);
    } catch { fail(); }
  });
}
export async function savedModel() {
  try {
    const cache=await caches.open('luma-speech-v1');
    return (await cache.keys()).length>0;
  } catch { return false; }
}
export const prepare = (auth,progress,cacheOnly=false) => run({auth,cacheOnly},20000,progress);
export const transcribe = samples => run({samples},10000);
export const cancelDevice = () => cancel?.();
window.addEventListener('pagehide',()=>{cancelDevice(); release();});
