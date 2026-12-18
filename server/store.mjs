import {ApiError} from './deepseek.mjs';
import {database} from './database.mjs';
import {cliStore} from './holst-cli.mjs';
import {boardStore} from './boards.mjs';
import {streakSummary} from './streak.mjs';
import {progressStore,score,shiftDay} from './progress.mjs';

const DAY = 86_400_000;
const intervals = [1,3,7,14,30];
export const normalize = value => value.toLowerCase().replace(/ё/g,'е').replace(/[’‘]/g,"'")
  .replace(/[^\p{L}\p{N}' -]/gu,'').replace(/\s+/g,' ').trim();
const personalDeck = id => 'user:'+id;
const readCard = row => row && ({...row,alternatives:JSON.parse(row.alternatives)});

async function goalStatus(tx,user,day) {
  return tx.one(`SELECT COALESCE((SELECT target FROM daily_goals WHERE user_id=$1),10) target,
    (SELECT count(*) FROM daily_correct WHERE user_id=$1 AND day=$2) AS count,
    (SELECT count(*) FROM cards WHERE deck=$3) AS size`,user,day,personalDeck(user));
}
async function completeIfReady(tx,user,day) {
  const {target,count,size} = await goalStatus(tx,user,day);
  return size>0 && count>=Math.min(size,target) &&
    Boolean(await tx.run('INSERT INTO study_days VALUES($1,$2) ON CONFLICT DO NOTHING',user,day));
}
async function award(tx,user,day,cardId) {
  if (await tx.one('SELECT 1 FROM study_days WHERE user_id=$1 AND day=$2',user,day)) return false;
  await tx.run(`INSERT INTO daily_correct(user_id,day,card_id,created)
    SELECT $1,$2,id,created FROM cards WHERE deck=$3 AND id=$4 ON CONFLICT DO NOTHING`,user,day,personalDeck(user),cardId);
  return completeIfReady(tx,user,day);
}
export async function insertCard(tx,deck,card,origin,now=Date.now()) {
  return tx.run(`INSERT INTO cards(deck,term_key,term,translation,ipa,example,alternatives,origin,created,phrasal)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(deck,term_key) DO NOTHING`,
    deck,normalize(card.term),card.term,card.translation,card.ipa,card.example,JSON.stringify(card.alternatives),origin,now,Number(Boolean(card.phrasal)));
}
const priorImport = (tx,deck,hash) => tx.one('SELECT found,added FROM imports WHERE deck=$1 AND fingerprint=$2',deck,hash);

export async function openStore(config) {
  const db = await database(config);
  const progress = progressStore(db);
  return {
    db, progress, cli:cliStore(db), boards:boardStore(db), close:db.close, personalDeck,
    user: (id,name) => db.run(`INSERT INTO users(id,name) VALUES($1,$2)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name WHERE users.name<>excluded.name`,id,name),
    async cardsFor(id) {
      const rows = await db.all(`SELECT c.*, COALESCE(r.stage,0) stage,COALESCE(r.due,0) due,
        COALESCE(r.attempts,0) attempts,COALESCE(r.correct,0) correct,
        COALESCE(r.correct_streak,LEAST(COALESCE(r.stage,0),2)) AS correct_streak
        FROM cards c LEFT JOIN reviews r ON r.card_id=c.id AND r.user_id=$1
        WHERE c.deck=$2 ORDER BY c.created DESC,c.id DESC`,id,personalDeck(id));
      return rows.map(readCard);
    },
    setGoal(user,today,target) {
      return db.transaction(user,async tx=>{
        await tx.run(`INSERT INTO daily_goals VALUES($1,$2) ON CONFLICT(user_id)
          DO UPDATE SET target=excluded.target`,user,target);
        return completeIfReady(tx,user,today);
      });
    },
    streak(user,today) {
      return db.transaction(user,async tx=>{
        const frozen = await progress.protection(tx,user,today);
        const days = await tx.all('SELECT day FROM study_days WHERE user_id=$1 AND day<=$2',user,today);
        const summary = streakSummary(days.map(r=>r.day),today,frozen);
        const refill = frozen.length ? shiftDay(frozen.at(-1),7) : null;
        const {target,count,size} = await goalStatus(tx,user,today);
        return {...summary,freezeReady:!refill || refill<=today,refill,frozen:frozen.filter(d=>d>=shiftDay(today,-29)),
          count,target,goal:summary.todayDone ? count : Math.min(target,size)};
      });
    },
    add: (deck,card,origin) => insertCard(db,deck,card,origin),
    deleteCard: (deck,id) => db.run('DELETE FROM cards WHERE deck=$1 AND id=$2',deck,id),
    async patch(deck,id,card) {
      try {
        return await db.run(`UPDATE cards SET term_key=$1,term=$2,translation=$3,ipa=$4,example=$5,alternatives=$6,phrasal=$7
          WHERE id=$8 AND deck=$9`,normalize(card.term),card.term,card.translation,card.ipa,card.example,
          JSON.stringify(card.alternatives),Number(Boolean(card.phrasal)),id,deck);
      } catch (e) { if (e.code==='23505') return false; throw e; }
    },
    getImport: (deck,hash) => priorImport(db,deck,hash),
    async knownImports(deck,hashes) {
      const rows = await db.all('SELECT fingerprint FROM imports WHERE deck=$1 AND fingerprint=ANY($2::text[])',deck,hashes);
      const known = new Set(rows.map(row=>row.fingerprint));
      return hashes.filter(hash=>known.has(hash));
    },
    importCards(deck,hash,cards,origin) {
      return db.transaction(deck.slice(5),async tx=>{
        const prior = await priorImport(tx,deck,hash);
        if (prior) return {...prior,added:0,duplicate:true};
        const now=Date.now();
        let added=0;
        for (const card of cards) added+=await insertCard(tx,deck,card,origin,now);
        await tx.run('INSERT INTO imports VALUES($1,$2,$3,$4,$5)',deck,hash,cards.length,added,now);
        return {found:cards.length,added,duplicate:false};
      });
    },
    async getCard(id,user) {
      return readCard(await db.one('SELECT * FROM cards WHERE id=$1 AND deck=$2',id,personalDeck(user)));
    },
    async matched(user,day) {
      return (await db.all('SELECT card_id FROM matched_pairs WHERE user_id=$1 AND day=$2',user,day)).map(r=>r.card_id);
    },
    match(user,day,cardId,hit,run) {
      return db.transaction(user,async tx=>{
        const reward = await score(tx,user,day,hit,run,'pairs');
        if (!hit) return {reward,newStudyDay:false};
        await tx.run('INSERT INTO matched_pairs VALUES($1,$2,$3) ON CONFLICT DO NOTHING',user,day,cardId);
        return {reward,newStudyDay:await award(tx,user,day,cardId)};
      });
    },
    review(user,cardId,correct,today,run,kind='practice') {
      return db.transaction(user,async tx=>{
        const reward = await score(tx,user,today,correct,run,kind);
        const prior = await tx.one('SELECT stage,due,correct_streak FROM reviews WHERE user_id=$1 AND card_id=$2',user,cardId);
        let stage = prior?.stage ?? 0;
        let due = prior?.due ?? 0;
        const correctStreak = correct ? Math.min(2,(prior?.correct_streak ?? stage)+1) : 0;
        if (kind === 'interval') {
          const now = Date.now();
          if (due > now) throw new ApiError(409,'Карточка уже повторена. Обнови список.');
          stage = correct ? Math.min(stage+1,intervals.length) : 0;
          due = now+(stage ? intervals[stage-1]*DAY : 600000);
        }
        await tx.run(`INSERT INTO reviews(user_id,card_id,stage,due,attempts,correct,correct_streak)
          VALUES($1,$2,$3,$4,1,$5,$6)
          ON CONFLICT(user_id,card_id) DO UPDATE SET stage=excluded.stage,due=excluded.due,
          attempts=reviews.attempts+1,correct=reviews.correct+excluded.correct,correct_streak=excluded.correct_streak`,
          user,cardId,stage,due,Number(correct),correctStreak);
        const newStudyDay = correct && await award(tx,user,today,cardId);
        return {correct,stage,due,correct_streak:correctStreak,newStudyDay,reward};
      });
    },
  };
}
