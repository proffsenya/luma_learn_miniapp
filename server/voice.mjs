import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ApiError } from './deepseek.mjs';

// Only accept mono signed 16-bit PCM at 16 kHz. Build the WAV container here.
function wave(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + pcm.length,4);
  header.write('WAVEfmt ',8);
  header.writeUInt32LE(16,16);
  header.writeUInt16LE(1,20);
  header.writeUInt16LE(1,22);
  header.writeUInt32LE(16000,24);
  header.writeUInt32LE(32000,28);
  header.writeUInt16LE(2,32);
  header.writeUInt16LE(16,34);
  header.write('data',36);
  header.writeUInt32LE(pcm.length,40);
  return Buffer.concat([header,pcm]);
}

export const tinyPath = resolve('data/voice/ggml-tiny.en.bin');

export function speechPool(limit = 2, capacity = 4, wait = 8000) {
  let active = 0;
  const pending = [], users = new Set();
  const busy = () => new ApiError(429,'Распознавание занято. Попробуй через несколько секунд.');
  return async (user, run) => {
    if (users.has(user) || active + pending.length >= limit + capacity) throw busy();
    users.add(user);
    try {
      if (active < limit) active++;
      else await new Promise((start, reject) => {
        const timer = setTimeout(() => {
          pending.splice(pending.indexOf(resume),1);
          reject(busy());
        },wait);
        const resume = () => { clearTimeout(timer); start(); };
        pending.push(resume);
      });
      try { return await run(); }
      finally {
        if (pending.length) pending.shift()();
        else active--;
      }
    } finally { users.delete(user); }
  };
}

export function localSpeech(model = existsSync(tinyPath) ? tinyPath : './data/voice/ggml-base.en.bin') {
  const binary = [resolve('data/voice/whisper-cli'), ...process.env.PATH.split(':').map(dir => resolve(dir,'whisper-cli'))].find(path => existsSync(path));
  if (!binary || !existsSync(model)) return;
  const schedule = speechPool();
  return async ({audio} = {}, user = "local") => {
    if (typeof audio !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio))
      throw new ApiError(400,'Некорректная запись.');
    const pcm = Buffer.from(audio,'base64');
    if (pcm.length < 8000 || pcm.length > 224000 || pcm.length % 2)
      throw new ApiError(400,'Произнеси слово ещё раз после включения микрофона.');
    let samples = 0, start = pcm.length, end = 0;
    for (let i=0; i<pcm.length; i+=2) {
      if (Math.abs(pcm.readInt16LE(i)) <= 250) continue;
      samples++;
      start = Math.min(start,i);
      end = i;
    }
    if (samples < 250) return {text:''};
    return schedule(user, async () => {
      try {
        const text = await new Promise((resolve,reject) => {
          // A non-dash basename keeps stdout segments enabled on 1.9.6.
          // No file output format is selected, including on older CLI builds.
          const proc = execFile('/usr/bin/nice',['-n','5',binary,'-m',model,'-l','en','-nt','-ng','-t','1','-of','luma','-f','-'],
            {timeout:25000,killSignal:'SIGKILL',maxBuffer:65536,env:{PATH:process.env.PATH,OMP_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1'}},
            (err,out) => err ? reject(err) : resolve(out));
          proc.stdin.on('error',() => proc.kill());
          // Preserve quiet consonants and avoid transcribing long trailing silence.
          const clip = pcm.subarray(Math.max(0,start-8000),end+12000);
          proc.stdin.end(wave(clip.length >= 35200 ? clip : Buffer.concat([clip,Buffer.alloc(35200-clip.length)])));
        });
        return {text:text.replace(/\[[^\]]*\]|\([^)]*\)/g,'').trim().slice(0,300)};
      } catch {
        throw new ApiError(503,'Не удалось распознать речь. Попробуй самопроверку.');
      }
    });
  };
}
