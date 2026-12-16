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

export function localSpeech(model = './data/voice/ggml-base.en.bin') {
  const binary = [resolve('data/voice/whisper-cli'), ...process.env.PATH.split(':').map(dir => resolve(dir,'whisper-cli'))].find(path => existsSync(path));
  if (!binary || !existsSync(model)) return;
  let busy = false;
  return async ({audio}) => {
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
    if (busy) throw new ApiError(429,'Распознавание занято. Попробуй через несколько секунд.');
    busy = true;
    try {
      const text = await new Promise((resolve,reject) => {
        const proc = execFile(binary,['-m',model,'-l','en','-nt','-ng','--prompt','English vocabulary practice. Apple. Think about. Move on.','-f','-'],
          {timeout:20000,maxBuffer:65536,env:{PATH:process.env.PATH}},
          (err,out) => err ? reject(err) : resolve(out));
        proc.stdin.on('error',reject);
        // Preserve quiet consonants and avoid transcribing long trailing silence.
        const clip = pcm.subarray(Math.max(0,start-8000),end+12000);
        proc.stdin.end(wave(clip.length >= 35200 ? clip : Buffer.concat([clip,Buffer.alloc(35200-clip.length)])));
      });
      return {text:text.replace(/\[[^\]]*\]|\([^)]*\)/g,'').trim().slice(0,300)};
    } catch {
      throw new ApiError(503,'Не удалось запустить локальное распознавание. Попробуй самопроверку.');
    } finally { busy = false; }
  };
}
