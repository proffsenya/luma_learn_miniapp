import {levelProgress} from '../public/practice.js';
import { randomUUID } from 'node:crypto';
import { ApiError } from './deepseek.mjs';

export const shiftDay = (day, offset) => new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0,10);
const level = xp => levelProgress(xp).level;
const conflict = () => new ApiError(409,'Раунд уже завершён или ответ был принят. Начни новую тренировку.');

async function points(tx,user,day,hit,finish,eligible) {
  const {xp:before,prev} = await tx.one(`SELECT coalesce(sum(xp),0) xp,
    coalesce(max(combo) FILTER (WHERE day=$2),0) prev FROM game_days WHERE user_id=$1`,user,day);
  const combo = hit == null ? prev : hit ? prev+1 : 0;
  const bonus = hit ? ({3:3,5:5}[combo] || (combo%10===0 ? 10 : 0)) : 0;
  const gained = (hit ? 5 : 0) + bonus + (finish && eligible ? 10 : 0);
  await tx.run(`INSERT INTO game_days(user_id,day,xp,combo,attempts,hits) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(user_id,day) DO UPDATE SET xp=game_days.xp+excluded.xp, combo=excluded.combo,
    attempts=game_days.attempts+excluded.attempts, hits=game_days.hits+excluded.hits`,
    user,day,gained,combo,Number(hit!=null),Number(!!hit));
  return {xp:before+gained,level:level(before+gained),levelUp:level(before+gained)>level(before),combo,bonus,gained,finish};
}

const practiceModes=new Set(['mix','errors','choice','voice','listen','reverse','gap','write']);
const create = (tx,user,id,kind,size,mode) => tx.run(
  `INSERT INTO game_runs(user_id,id,kind,size,started,mode) VALUES($1,$2,$3,$4,$5,$6)
   ON CONFLICT(user_id,id) DO NOTHING`,user,id,kind,size,Date.now(),
   kind==='practice' && practiceModes.has(mode) ? mode : kind);
const getRun = (tx,user,id) => tx.one('SELECT * FROM game_runs WHERE user_id=$1 AND id=$2 FOR UPDATE',user,id);

export async function score(tx,user,day,hit,meta,kind) {
  let finish = false, eligible=false;
  if (meta != null) {
    const {id,size,step} = meta;
    if (typeof id !== 'string' || !/^[a-z0-9-]{12,64}$/i.test(id) || !Number.isSafeInteger(step) ||
        !Number.isSafeInteger(size) || size < 0 || size > 30 || (kind === 'blitz') !== (size === 0))
      throw new ApiError(400,'Проверь параметры раунда.');
    let row = await getRun(tx,user,id);
    if (!row && kind !== 'blitz' && step === 0) {
      await create(tx,user,id,kind,size,meta.mode);
      row = await getRun(tx,user,id);
    }
    if (!row || row.kind !== kind || row.done || row.steps !== step || row.size !== size) throw conflict();
    if (kind === 'blitz' && Date.now() >= row.started + 60000) throw new ApiError(409,'Время вышло.');
    eligible = row.hits>0 || hit;
    finish = size > 0 && (kind === 'pairs' ? row.hits + Number(hit) : step+1) >= size;
    await tx.run('UPDATE game_runs SET steps=steps+1,hits=hits+$1,done=$2 WHERE user_id=$3 AND id=$4',
      Number(hit),Number(finish),user,id);
  }
  return points(tx,user,day,hit,finish,eligible);
}

export function progressStore(db) {
  return {
    async track(user,{id,mode,size,finished}) {
      const browse=mode==='browse';
      if(typeof id!=='string'|| !/^[a-f0-9]{32}$/.test(id) || !Number.isSafeInteger(size) ||
          size<1 || size>(browse ? 2147483647 : 30) || (!browse && finished!=null) ||
          !(browse || practiceModes.has(mode) || mode==='pairs' || mode==='interval'))
        throw new ApiError(400,'Проверь параметры тренировки.');
      const kind=practiceModes.has(mode)?'practice':mode;
      await create(db,user,id,kind,size,mode);
      if(browse && finished===true)
        await db.run("UPDATE game_runs SET done=1 WHERE user_id=$1 AND id=$2 AND kind='browse' AND size=$3",user,id,size);
      return {ok:true};
    },
    async start(user) {
      const id = randomUUID();
      await create(db,user,id,'blitz',0);
      return {id,remaining:60000};
    },
    finish(user,day,id) {
      return db.transaction(user,async tx=>{
        const row = typeof id === 'string' && await getRun(tx,user,id);
        if (!row || row.kind !== 'blitz') throw conflict();
        const remaining = row.started + 60000 - Date.now();
        if (remaining > 0) return {remaining};
        const result = {correct:row.hits,attempts:row.steps};
        if (!row.done) {
          await tx.run('UPDATE game_runs SET done=1 WHERE user_id=$1 AND id=$2',user,id);
          if (row.hits) result.reward = await points(tx,user,day,null,true,true);
        }
        return result;
      });
    },
    async protection(tx,user,day) {
      const prior = shiftDay(day,-1);
      await tx.run(`INSERT INTO freezes(user_id,day) SELECT $1::text,$2::text
        WHERE EXISTS(SELECT 1 FROM study_days WHERE user_id=$1 AND day=$3)
        AND NOT EXISTS(SELECT 1 FROM study_days WHERE user_id=$1 AND day=$2)
        AND NOT EXISTS(SELECT 1 FROM freezes WHERE user_id=$1 AND day>$4 AND day<=$5)
        ON CONFLICT DO NOTHING`,user,prior,shiftDay(day,-2),shiftDay(prior,-7),day);
      return (await tx.all('SELECT day FROM freezes WHERE user_id=$1 AND day<=$2 ORDER BY day',user,day)).map(r=>r.day);
    },
    async state(user,day) {
      const {xp,combo} = await db.one(`SELECT coalesce(sum(xp),0) xp,coalesce(max(combo) FILTER(WHERE day=$2),0) combo
        FROM game_days WHERE user_id=$1`,user,day);
      const activity = await db.all(`SELECT day, attempts FROM game_days WHERE user_id=$1 AND day BETWEEN $2 AND $3`,user,shiftDay(day,-29),day);
      const history = await db.all(`SELECT day FROM study_days WHERE user_id=$1 AND day>=$2
        UNION SELECT day FROM daily_correct WHERE user_id=$1 AND day>=$2
        UNION SELECT day FROM matched_pairs WHERE user_id=$1 AND day>=$2`,user,shiftDay(day,-29));
      const known = new Set(history.map(r=>r.day));
      const days = Array.from({length:30},(_,i)=>{
        const date = shiftDay(day,i-29);
        return {day:date, count:activity.find(a=>a.day===date)?.attempts ?? (known.has(date) ? null : 0)};
      });
      return {xp,level:level(xp),combo,days};
    },
  };
}
