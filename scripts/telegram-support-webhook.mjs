const [, , address] = process.argv;
const token=process.env.TELEGRAM_BOT_TOKEN;
const secret=process.env.LUMA_SUPPORT_WEBHOOK_SECRET?.trim();
if (!token || !/^[a-zA-Z0-9_-]{32,128}$/.test(secret??'') || !/^[1-9]\d{0,15}$/.test(process.env.LUMA_OWNER_ID?.trim()??'')) {
  console.error('Укажите настройки Telegram и отдельный секрет поддержки.');process.exit(1);
}
try {
  const target=new URL(address);
  if(target.protocol!=='https:'||target.username||target.password||target.search||target.hash||target.pathname!=='/') throw Error();
  const url=new URL('/api/telegram/support',target).href;
  const api=async(method,body)=>{
    const res=await fetch('https://api.telegram.org/bot'+token+'/'+method,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)
    });
    const data=await res.json();
    if(!res.ok||!data.ok) throw Error();
    return data.result;
  };
  const existing=await api('getWebhookInfo',{});
  if(existing.url && existing.url!==url){
    console.error('У бота уже настроен другой webhook. Оставил его без изменений.');process.exit(2);
  }
  const route=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',
    'X-Telegram-Bot-Api-Secret-Token':secret},body:'{}',signal:AbortSignal.timeout(8000)});
  if(!route.ok||!(await route.json()).ok) throw Error();
  await api('setWebhook',{url,secret_token:secret,allowed_updates:['message'],drop_pending_updates:false});
  if((await api('getWebhookInfo',{})).url!==url) throw Error();
  const commands=await api('getMyCommands',{});
  for(const [command,description] of [['start','Открыть Luma'],['support','Написать в поддержку'],['cancel','Отменить обращение']]) {
    if(!commands.some(item=>item.command===command)) commands.push({command,description});
  }
  await api('setMyCommands',{commands});
  console.log('Telegram подтвердил webhook поддержки. Проверьте два личных чата перед публикацией ссылки.');
} catch {
  console.error('Не удалось подтвердить webhook. Проверьте HTTPS и конфигурацию Telegram на сервере.');process.exitCode=1;
}
