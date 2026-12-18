import { createHmac, timingSafeEqual } from 'node:crypto';

const id = value => /^[1-9]\d{0,15}$/.test(String(value ?? '')) ? String(value) : null;
const safe = (a,b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
const neutral = {ok:true};
const media = ['photo','document','video','audio','voice','animation','video_note','sticker'];
const canCopy = m => media.some(k => m[k]);
const maxAge = 7 * 86400;
const ref = String.raw`LUMA-(ask|ticket|reply):(\d{1,16}):(\d{1,16}):(\d{1,12}):([a-f0-9]{32})`;
const refPattern = new RegExp('(?:^|\\n)'+ref+'$');

export function telegramSupport({botToken, ownerId, secret, call, now = Date.now} = {}) {
  const owner = id(ownerId);
  const bot = id(botToken?.split(':')[0]);
  if (!owner || !bot || !/^[a-zA-Z0-9_-]{32,128}$/.test(secret ?? '')) return null;
  const api = call || (async (method, body) => {
    const res = await fetch('https://api.telegram.org/bot'+botToken+'/'+method, {
      method:'POST', headers:{'Content-Type':'application/json'},
      signal:AbortSignal.timeout(7000), body:JSON.stringify(body),
    });
    let data;
    try { data = await res.json(); } catch { throw new Error('Telegram support unavailable'); }
    if (!res.ok || !data.ok) {
      const error = new Error('Telegram support delivery failed');
      error.telegramCode = Number(data.error_code || res.status);
      throw error;
    }
    return data.result;
  });
  const sign = data => createHmac('sha256', secret).update('luma-support-v1:'+data).digest('hex').slice(0,32);
  const marker = (kind,chat,message,stamp = Math.floor(now()/1000)) => {
    const data = `LUMA-${kind}:${chat}:${message}:${stamp}`;
    return data+':'+sign(data);
  };
  const decode = reply => {
    if (reply?.from?.is_bot !== true || id(reply.from.id) !== bot) return null;
    const match = (reply.text || reply.caption || '').match(refPattern);
    if (!match) return null;
    const [,kind,chat,message,seconds,sig] = match;
    const age = Math.floor(now()/1000) - Number(seconds);
    if (age < -60 || age > maxAge ||
        !safe(sig,sign(`LUMA-${kind}:${chat}:${message}:${seconds}`))) return null;
    return {kind,chat,message};
  };
  const send = (chat_id,text,additional={}) => api('sendMessage',{
    chat_id,text,link_preview_options:{is_disabled:true},...additional
  });
  const prompted = (chat,text,kind,mid,additional={}) =>
    send(chat,text+'\n\n'+marker(kind,chat,mid),{
      reply_markup:{force_reply:true,input_field_placeholder:'Напиши сообщение в поддержку'},...additional,
    });

  const seen = new Map(), pending = new Map();
  const recent = new Map();
  // Only an explicit support request authorizes forwarding the next private message.
  const waiting = new Map();
  function arm(chat,mid,prompt) {
    if(waiting.size>=4096) waiting.delete(waiting.keys().next().value);
    waiting.set(chat,{mid:Number(mid),prompt,until:now()+15*60000});
  }
  const rate = chat => {
    const time=now();
    if (recent.size > 4096) for (const [k,v] of recent) if (v.until <= time) recent.delete(k);
    if (!recent.has(chat) && recent.size >= 4096) return false;
    const entry=recent.get(chat);
    if (!entry || entry.until <= time) {recent.set(chat,{until:time+60000,count:1});return true;}
    return ++entry.count <= 5;
  };
  async function handle(update) {
    const m=update.message;
    const chat=id(m?.chat?.id), actor=id(m?.from?.id), mid=id(m?.message_id);
    if (m?.chat?.type!=='private'||!chat||actor!==chat||!mid||m?.from?.is_bot) return neutral;
    const body=typeof m.text==='string' ? m.text.trim() : '';
    const reply=decode(m.reply_to_message);
    if (/^\/(?:start|cancel)(?:@[a-z0-9_]+)?$/i.test(body)) {
      waiting.delete(chat);
      if(!rate(chat)) return neutral;
      if(/^\/cancel/i.test(body)) await send(chat,'Обращение отменено.');
      else await send(chat,'Привет! Это Luma 🐼\n\nДобавляй английские слова, тренируй произношение и повторяй карточки каждый день.',{
        reply_markup:{inline_keyboard:[[{text:'Открыть Luma',web_app:{url:process.env.LUMA_PUBLIC_URL||'https://lumalearn.pro'}}]]}
      });
      return neutral;
    }
    if (chat===owner && reply?.kind==='ticket' && !body.startsWith('/')) {
      if (!id(reply.chat)||reply.chat===owner||!id(reply.message)) return neutral;
      try {
        if (body && !body.startsWith('/')) {
          await prompted(reply.chat,'Ответ поддержки LumaLearn:\n\n'+body.slice(0,3500),'reply',reply.message);
        } else if (canCopy(m)) {
          await api('copyMessage',{chat_id:reply.chat,from_chat_id:chat,message_id:Number(mid),
            caption:'Вложение от поддержки LumaLearn. Чтобы написать ещё, отправь /support.'});
        } else return neutral;
      } catch (err) {
        if (![400,403].includes(err.telegramCode)) throw err;
        await send(owner,'Не удалось доставить ответ: пользователь недоступен для бота.');
        return neutral;
      }
      await send(owner,'Ответ отправлен.').catch(()=>{});
      return neutral;
    }
    if (/^\/(?:support(?:@[a-z0-9_]+)?|start(?:@[a-z0-9_]+)?\s+support)$/i.test(body)) {
      if (!rate(chat)) return neutral;
      const prompt=await send(chat,(chat===owner?'Проверка поддержки для владельца. Тестовое обращение придёт сюда.':'Поддержка Luma. Владелец получит твоё следующее сообщение.')+
        '\n\nОпиши проблему или приложи скриншот в течение 15 минут. Не присылай пароли и коды входа.\n\n/cancel — отменить',{
        reply_markup:{force_reply:true,input_field_placeholder:'Напиши сообщение в поддержку'}
      });
      arm(chat,mid,prompt.message_id);
      return neutral;
    }
    if (body.startsWith('/') || (!body&&!canCopy(m))) return neutral;
    const intent=waiting.get(chat);
    const direct=!m.reply_to_message && intent?.until>now() && Number(mid)>intent.mid;
    const quoted=(reply?.chat===chat && reply.kind==='reply') ||
      (intent?.until>now() && m.reply_to_message?.from?.is_bot===true &&
        id(m.reply_to_message.from.id)===bot && m.reply_to_message.message_id===intent.prompt);
    if (!direct && !quoted) {
      if(!m.reply_to_message && rate(chat)) await send(chat,'Чтобы передать сообщение в поддержку, сначала отправь /support.');
      return neutral;
    }
    if (!rate(chat)) return neutral;
    waiting.delete(chat);
    const label=chat===owner?'🧪 Тестовое обращение владельца. Канал поддержки работает.':
      'Новое обращение в поддержку Luma. Ответь на это сообщение, чтобы написать пользователю.';
    const ticket=marker('ticket',chat,mid);
    try {
      if (body) await send(owner,label+'\n\n'+body.slice(0,3300)+'\n\n'+ticket);
      else if (['photo','document','video','audio','voice','animation'].some(k=>m[k])) {
        await api('copyMessage',{chat_id:owner,from_chat_id:chat,message_id:Number(mid),
          caption:label+'\n\n'+String(m.caption??'').slice(0,750)+'\n\n'+ticket});
      } else {
        if(intent) waiting.set(chat,intent);
        return await send(chat,'Для обращения отправь текст, фото, файл, видео или голосовое.').then(()=>neutral);
      }
    } catch (err) {
      if(intent && !waiting.has(chat)) waiting.set(chat,intent);
      if (![400,403].includes(err.telegramCode)) throw err;
      await send(chat,'Не удалось передать сообщение в поддержку. Попробуй позже и не отправляй личные данные в общий чат.').catch(()=>{});
      return neutral;
    }
    if(chat===owner) return neutral;
    await send(chat,'Сообщение передано в поддержку. Ответ придёт сюда.').catch(()=>{});
    return neutral;
  }
  async function update(update) {
    const key=Number.isSafeInteger(update.update_id) ? update.update_id : null;
    if (key===null || seen.has(key)) return neutral;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 80) throw new Error('Telegram support busy');
    const job=handle(update).then(result=>{
      seen.set(key,true);
      if (seen.size>2048) seen.delete(seen.keys().next().value);
      return result;
    }).finally(()=>pending.delete(key));
    pending.set(key,job);
    return job;
  }
  return {update, authorized: value=>safe(value,secret)};
}
