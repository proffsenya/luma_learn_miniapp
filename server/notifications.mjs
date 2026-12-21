import {analytics} from './analytics.mjs';
import {ApiError} from './deepseek.mjs';
import {studyDay} from './streak.mjs';
import {createHash} from 'node:crypto';

const dayMs=86400000;
const templates={
  streak:'🔥 Сохрани серию в Luma! Выполни дневную цель до полуночи.',
  review:'🧠 Пора повторить слова. Открой «Сегодня» → «Повторение» в Luma.',
  words:'📚 В твоём словаре Luma появились новые слова. Загляни в «Практику» → «Карточки».'
};
const flags={lesson:'words_since IS NOT NULL',streak:'streak',review:'review',news:'news',words:'words_since IS NOT NULL'};
const prefs='streak,review,news,words_since IS NOT NULL AS words';
const zoneOf=value=>{
  try {return new Intl.DateTimeFormat('en',{timeZone:value||'UTC'}).resolvedOptions().timeZone;}
  catch {return 'UTC';}
};
const announcement=text=>{
  if(typeof text!=='string'||!text.trim()||text.length>1500) throw new ApiError(400,'Введи от 1 до 1500 символов.');
  return '✨ Обновление Luma\n\n'+text.trim();
};

export function notifications(db,{local,botToken,ownerId,send,streak}) {
  const target=/^[1-9]\d{0,15}$/.test(ownerId||'') ? ownerId : null;
  const canTest=Boolean(target && botToken);
  const audience=local ? "user_id='local'" : "user_id ~ '^[1-9][0-9]*$'";
  const owner=id=>local ? id==='local' : id===target;
  const deliver=send || (async (chat_id,text,reply_markup)=>{
    const res=await fetch('https://api.telegram.org/bot'+botToken+'/sendMessage',{
      method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(10000),
      body:JSON.stringify({chat_id,text,reply_markup,link_preview_options:{is_disabled:true}})
    });
    return res.json();
  });
  async function visit(id,zone){
    const now=Date.now();
    const row=await db.one(`WITH visit AS (
      INSERT INTO app_visits(day,user_id) SELECT $4::date,$1::text WHERE $1::text ~ '^[1-9][0-9]*$'
      ON CONFLICT DO NOTHING
    ) INSERT INTO notification_settings(user_id,seen,zone,streak,review,words_since,first_day)
      VALUES($1,$2,$3,true,true,$2,$4)
      ON CONFLICT(user_id) DO UPDATE SET seen=excluded.seen,zone=excluded.zone RETURNING ${prefs}`,
      id,now,zoneOf(zone),new Date(now).toISOString().slice(0,10));
    return {...row,owner:owner(id),localEnabled:local&&canTest};
  }
  async function settings(id,{key,enabled},zone){
    if((local&&(!canTest||id!=='local'||key==='news'))||!Object.hasOwn(flags,key)||typeof enabled!=='boolean') throw new ApiError(400,'Недоступная настройка.');
    await visit(id,zone);
    const set=key==='words'?'words_since=CASE WHEN $2 THEN COALESCE(words_since,$3) ELSE NULL END':key+'=$2';
    await db.run('UPDATE notification_settings SET '+set+' WHERE user_id=$1',id,enabled,...(key==='words'?[Date.now()]:[]));
    return {ok:true};
  }
  async function stats(){
    const counts=await db.one(`SELECT count(*) total,count(*) FILTER(WHERE seen>$1) active,
      count(*) FILTER(WHERE seen>$2) weekly,count(*) FILTER(WHERE seen>$3) monthly,
      count(*) FILTER(WHERE news) subscribers FROM users LEFT JOIN notification_settings ON id=user_id
      WHERE id ~ '^[1-9][0-9]*$'`,Date.now()-dayMs,Date.now()-7*dayMs,Date.now()-30*dayMs);
    const history=await db.all(`SELECT message,created,count(*) total,count(*) FILTER(WHERE status='sent') sent,
      count(*) FILTER(WHERE status='failed') failed,count(*) FILTER(WHERE status='cancelled') cancelled
      FROM deliveries WHERE kind='news' GROUP BY batch,created,message ORDER BY created DESC LIMIT 3`);
    return {...counts,history,templates,canTest,analytics:await analytics(db)};
  }
  let testing=false,lastTest=-Infinity;
  async function test({kind,text}){
    if(!target||!botToken) throw new ApiError(400,'Настрой ID владельца и токен бота.');
    const message=kind==='news'?announcement(text):Object.hasOwn(templates,kind)&&templates[kind];
    if(!message) throw new ApiError(400,'Выбери тип уведомления.');
    if(testing||Date.now()-lastTest<2000) throw new ApiError(429,'Подожди пару секунд.');
    testing=true;
    lastTest=Date.now();
    try {
      const result=await deliver(target,'🧪 Тест · только владельцу\n\n'+message);
      if(!result.ok) throw new ApiError(400,'Telegram не принял сообщение. Открой своего бота, нажми «Старт» и проверь ID.');
      return {ok:true};
    } catch(error) {
      if(error instanceof ApiError) throw error;
      throw new ApiError(502,'Не удалось подтвердить отправку. Проверь чат с ботом.');
    } finally {testing=false;}
  }
  async function broadcast({text,confirmed,recipients}){
    if(local||confirmed!==true) throw new ApiError(403,'Рассылка доступна владельцу в Telegram после подтверждения.');
    const message=announcement(text),now=Date.now();
    const batch=createHash('sha256').update(studyDay('UTC')+message).digest('hex');
    return db.transaction(null,async tx=>{
      const result=await tx.run(`INSERT INTO deliveries(user_id,kind,batch,message,created)
        SELECT user_id,'news',$1,$2,$3 FROM notification_settings WHERE news AND user_id ~ '^[1-9][0-9]*$'
        ON CONFLICT DO NOTHING`,batch,message,now);
      if(!result||result!==recipients) throw new ApiError(409,'Рассылка уже создана или число подписчиков изменилось. Обнови панель.');
      return {queued:result};
    });
  }
  async function plan(){
    if(local&&!canTest) return;
    const now=Date.now();
    const users=await db.all(`SELECT * FROM notification_settings WHERE (streak OR review OR words_since IS NOT NULL) AND ${audience}`);
    for(const u of users){
      const id=u.user_id,zone=u.zone;
      const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(now));
      const day=studyDay(zone,new Date(now));
      async function enqueue(kind,message=templates[kind]){
        await db.run(`INSERT INTO deliveries(user_id,kind,batch,message,created) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,id,kind,day,message,now);
      }
      if(hour===20&&u.streak){
        const s=await streak(id,day);
        if(s.current&&!s.todayDone&&s.goal>s.count) await enqueue('streak',templates.streak+' Осталось до цели — '+(s.goal-s.count)+'.');
      }
      if(hour===12&&u.review&&await db.one(`SELECT 1 FROM reviews WHERE user_id=$1 AND due>0 AND due<=$2 LIMIT 1`,id,now))
        await enqueue('review');
      if(hour===18&&u.words_since!=null){
        const {n}=await db.one(`SELECT count(*) n FROM cards WHERE deck=$1 AND created>GREATEST($2::bigint,
          COALESCE((SELECT max(created) FROM deliveries WHERE user_id=$3 AND kind='words' AND status='sent'),0))`,'user:'+id,u.words_since,id);
        if(n) await enqueue('words',templates.words+' Добавлено — '+n+'.');
      }
    }
  }
  async function dispatch(){
    if(local&&!canTest) return;
    const now=Date.now();
    const item=await db.one(`UPDATE deliveries SET status='sending',retry_at=$1+60000::bigint WHERE (user_id,kind,batch)=(
      SELECT user_id,kind,batch FROM deliveries WHERE status='queued' AND retry_at<=$1 AND ${audience} ORDER BY created LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING *`,now);
    if(!item) return;
    const {user_id:id,kind,batch,message}=item;
    let status='cancelled',retry=0;
    const enabled=await db.one('SELECT zone FROM notification_settings WHERE user_id=$1 AND '+flags[kind],id);
    const completed=enabled&&kind==='streak'&&await db.one('SELECT 1 FROM study_days WHERE user_id=$1 AND day=$2',id,batch);
    const lesson=kind==='lesson' && !local && await db.one(`SELECT 1 FROM lessons l JOIN cli_boards b ON b.student=l.student AND b.board=l.board
      JOIN lesson_watch w ON w.binding=b.id WHERE l.student=$1 AND draft=$2
      AND jsonb_path_exists(l.candidates, '$[*] ? (@.translation like_regex "[А-Яа-яЁё]")')`,id,batch);
    if(enabled&&!completed&&(lesson||kind==='news'||(now-item.created<3600000 && studyDay(enabled.zone)===batch))){
      try {
        const markup=lesson ? {inline_keyboard:[['Посмотреть слова','Пропустить'].map((text,i)=>({
          text,web_app:{url:(process.env.LUMA_PUBLIC_URL||'https://lumalearn.pro')+'/?lesson='+batch+(i?'&skip=1':'')}
        }))]} : undefined;
        const result=await deliver(local?target:id,message,markup);
        status=result.ok?'sent':'failed';
        if(result.error_code===429){
          retry=Date.now()+1000*(Number(result.parameters?.retry_after)||30);
          status='queued';
        }
        if(result.error_code===403) await db.run('UPDATE notification_settings SET streak=false,review=false,news=false,words_since=NULL WHERE user_id=$1',id);
      } catch {status='failed';}
    }
    await db.run('UPDATE deliveries SET status=$4,retry_at=$5 WHERE user_id=$1 AND kind=$2 AND batch=$3',id,kind,batch,status,retry);
    return retry||true;
  }
  let planning=false,sending=false,wake=0;
  function start(){
    if(!botToken||(local&&!target)) return ()=>{};
    async function schedule(){
      if(planning) return;
      planning=true;
      try {
        await db.run(`UPDATE deliveries SET status='failed' WHERE status='sending' AND retry_at<$1 AND ${audience}`,Date.now());
        await plan();
      } catch {console.error('Ошибка планирования уведомлений');}
      finally {planning=false;}
    }
    const timer=setInterval(schedule,5*60000);
    schedule();
    const worker=setInterval(async()=>{
      if(sending||wake>Date.now()) return;
      sending=true;
      try {
        const result=await dispatch();
        if(!result) wake=Date.now()+3000;
        if(typeof result==='number') wake=result;
      } catch {console.error('Ошибка очереди уведомлений');}
      finally {sending=false;}
    },200);
    return ()=>{clearInterval(timer);clearInterval(worker);};
  }
  return {owner,visit,settings,stats,test,broadcast,plan,dispatch,start};
}
