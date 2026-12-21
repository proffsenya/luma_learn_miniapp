import {randomUUID} from 'node:crypto';
import {ApiError,cleanCard} from './deepseek.mjs';
import {normalize,insertCard} from './store.mjs';
import {materials,frameContents} from './holst-cli.mjs';

const stale = () => new ApiError(409,'Подборка изменилась. Открой её заново.');
const json = JSON.stringify;
// Keep snapshot fingerprints stable. Only sticker extraction has a new cache version.
const stickerKey = digest => 'sticker-v3:'+digest;
function stickerText(value) {
  return value.split(/[\n·•]+/).map(line=>line.trim().replace(/\\+$/, '').trim())
    .filter(line=>/[a-z]/i.test(line) && !line.includes('?')).join('\n');
}
// Old drafts can contain raw notes without translations. Preserve the original
// indices so selecting a translated card can never save a different word.
const visible = card => !card.manual && /[а-яё]/i.test(card.translation);
const visibleCards = `jsonb_path_query_array(candidates, '$[*] ? (@.translation like_regex "[А-Яа-яЁё]")')`;
const watchMinutes = 30;
export function lessons(store,client,extract) {
  const {db,personalDeck}=store;
  async function draft(user,id,tx=db) {
    const row=typeof id==='string' && await tx.one('SELECT * FROM lessons WHERE student=$1 AND draft=$2',user,id);
    if (!row) throw stale();
    return row;
  }
  async function analyze(user,board,frame,items,job,changed=null,checkpoint=null) {
    const key=[user,board,frame.id];
    const old=await db.one('SELECT candidates FROM lessons WHERE student=$1 AND board=$2 AND frame=$3',...key);
    const cached=await db.all('SELECT digest,cards FROM lesson_materials WHERE student=$1 AND board=$2 AND digest=ANY($3::text[])',user,board,[...items].flatMap(([k,item])=>item.sticker?[k,'sticker-v2:'+k,stickerKey(k)]:[k]));
    const cache=new Map(cached.map(r=>[r.digest,r.cards]));
    const pool=new Map();
    function rank(card) {
      const term=normalize(card.term);
      if (!pool.has(term) || pool.get(term).priority<card.priority) pool.set(term,card);
    }
    const previous=new Set(old?.candidates.filter(visible).map(c=>normalize(c.term)));
    job.total=items.size;
    for (const [digest,item] of items) {
      if (job.cancelled()) return;
      const cacheKey=item.sticker ? stickerKey(digest) : digest;
      let cards=cache.get(cacheKey);
      const fresh=!changed || changed.has(digest);
      if (item.sticker && !cards) {
        const legacy=cache.get('sticker-v2:'+digest) ?? cache.get(digest);
        if (legacy && (!fresh || (legacy.length && legacy.every(visible)))) cards=legacy.filter(visible);
      }
      if (!cards && fresh) {
        const value=item.sticker ? stickerText(item.value) : item.value;
        if (item.sticker && !value) { job.processed++; continue; }
        let source;
        try {
          source=item.id ? {type:'image',value:await client.image(user,board,item.id)} : {type:'text',value};
        } catch(e) {
          if (![400,413].includes(e.status)) throw e;
          job.warning='Часть изображений пропущена из-за формата или размера.';
          continue;
        }
        cards=(await extract({...source,lesson:true,sticker:Boolean(item.sticker)})).flatMap(input=>{
          const card=cleanCard(input);
          return card ? [{...card,priority:input.priority ?? (card.phrasal ? 85 : 70)}] : [];
        });

        // Keep completed calls even when a later material fails or the app is restarted.
        await db.run('INSERT INTO lesson_materials VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',user,board,cacheKey,json(cards));
      }
      if (cards) {
        for (const card of cards) if (fresh || previous.has(normalize(card.term))) rank(card);
      }
      job.processed++;
    }
    if (job.cancelled()) return;
    const known=new Set((await db.all('SELECT term_key FROM cards WHERE deck=$1',personalDeck(user))).map(r=>r.term_key));
    const cards=[...pool.values()].filter(c=>visible(c) && !known.has(normalize(c.term))).sort((a,b)=>b.priority-a.priority);
    const count=cards.filter(c=>!previous.has(normalize(c.term))).length;
    const id=cards.length ? randomUUID() : null;
    await db.transaction(user,async tx=>{
      await tx.run(`INSERT INTO lessons(student,board,frame,title,draft,candidates,updated)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(student,board,frame) DO UPDATE SET
        title=excluded.title,draft=excluded.draft,candidates=excluded.candidates,updated=excluded.updated`,
        ...key,frame.title,id,json(cards),Date.now());
      if (checkpoint) await tx.run('UPDATE lesson_watch SET snapshot=$1 WHERE binding=$2',json(checkpoint.snapshot),checkpoint.id);
      if (changed && count) await tx.run(`INSERT INTO deliveries(user_id,kind,batch,message,created)
        VALUES($1,'lesson',$2,$3,$4)`,user,id,'📚 '+frame.title.slice(0,120)+' · новых слов — '+count+'. Проверь подборку в Luma.',Date.now());
    });
    job.draft=id;
  }
  async function decide(user,{id,selected},skip) {
    return db.transaction(user,async tx=>{
      const row=await draft(user,id,tx);
      const deck=personalDeck(user);
      const records=[];
      if (!skip) {
        if (!Array.isArray(selected)||!selected.length||selected.length>row.candidates.length||
          selected.some(i=>!Number.isInteger(i)||!row.candidates[i])) throw stale();
        for (const i of new Set(selected)) {
          const card=row.candidates[i];
          if (!visible(card)) throw stale();
          if (await insertCard(tx,deck,card,'holst'))
            records.push(await tx.one('SELECT * FROM cards WHERE deck=$1 AND term_key=$2',deck,normalize(card.term)));
        }
        if (records.length) await tx.run(`INSERT INTO lesson_undo VALUES($1,$2,$3,$4,$5,$6)
          ON CONFLICT(student) DO UPDATE SET batch=excluded.batch,board=excluded.board,frame=excluded.frame,
          title=excluded.title,records=excluded.records`,user,id,row.board,row.frame,row.title,json(records));
      }
      await tx.run("UPDATE lessons SET draft=NULL,candidates='[]',added=added+$1 WHERE student=$2 AND draft=$3",records.length,user,id);
      return {added:records.length};
    });
  }
  async function undo(user,id) {
    return db.transaction(user,async tx=>{
      const last=await tx.one('DELETE FROM lesson_undo WHERE student=$1 AND batch=$2 RETURNING *',user,id);
      if (!last) throw stale();
      const removed=await tx.run(`DELETE FROM cards c WHERE deck=$1 AND to_jsonb(c) IN (SELECT jsonb_array_elements($2::jsonb))
        AND NOT EXISTS(SELECT 1 FROM reviews WHERE card_id=c.id)
        AND NOT EXISTS(SELECT 1 FROM matched_pairs WHERE card_id=c.id)`,personalDeck(user),json(last.records));
      await tx.run('UPDATE lessons SET added=greatest(0,added-$1) WHERE student=$2 AND board=$3 AND frame=$4',removed,user,last.board,last.frame);
      return {removed,kept:last.records.length-removed};
    });
  }
  // The CLI has no event stream. Baseline the board without sending any content to AI.
  async function poll(row,job) {
    const {student,board,id,snapshot}=row;
    const nodes=new Map();
    // Keep the CLI cache available for offline image reads after the last page.
    for (let attempt=0; attempt<2; attempt++) {
      try {
        for await (const page of client.pages(student,board,{keepSnapshot:true})) {
          for (const o of page) nodes.set(o.id,o);
        }
        break;
      } catch (error) {
        if (attempt || error.status!==502) throw error;
        nodes.clear();
        await new Promise(resolve=>setTimeout(resolve,2000));
        if (job.cancelled()) return;
      }
    }
    client.cachePreviews?.(student,board,nodes);
    // Remember previously seen content even if Holst briefly omits a frame or object.
    const next={...snapshot};
    for (const f of nodes.values()) {
      if (f.kind!=='frame'||!/^[a-f0-9-]{36}$/i.test(f.id)) continue;
      const items=materials(frameContents(nodes,f.id,true));
      if (!snapshot) { next[f.id]=[...items.keys()]; continue; }
      const before=new Set(snapshot[f.id]);
      const changed=new Set([...items.keys()].filter(k=>!before.has(k)));
      if (changed.size) {
        next[f.id]=[...before,...changed];
        snapshot[f.id]=next[f.id];
        await analyze(student,board,{id:f.id,title:f.text?.trim()||f.id},items,job,changed,{snapshot,id});
        if (job.cancelled()) return;
      }
    }
    await db.run('UPDATE lesson_watch SET snapshot=$1,error=NULL,due=$2 WHERE binding=$3',json(next),Date.now()+watchMinutes*60000,id);
  }
  return {analyze,decide,undo,poll,watchMinutes,
    async preview(user,id) {
      const {title,candidates}=await draft(user,id);
      const known=new Set((await db.all('SELECT term_key FROM cards WHERE deck=$1',personalDeck(user))).map(r=>r.term_key));
      const cards=candidates.map((c,index)=>({...c,index})).filter(c=>visible(c) && !known.has(normalize(c.term)));
      return {title,id,cards:cards.map(({term,translation,index})=>({term,translation,index,checked:true}))};
    },
    async state(user) {
      const drafts=(await db.all(`SELECT board,title,draft,jsonb_array_length(${visibleCards}) AS count FROM lessons WHERE student=$1 AND draft IS NOT NULL ORDER BY updated DESC`,user)).filter(d=>d.count>0);
      const last=await db.one('SELECT title,batch,jsonb_array_length(records) AS count FROM lesson_undo WHERE student=$1',user);
      return {drafts,last};
    },
    history:(user,board)=>db.all(`SELECT frame,added,CASE WHEN jsonb_array_length(${visibleCards})>0 THEN draft END AS draft FROM lessons WHERE student=$1 AND board=$2`,user,board),
    async forget(user,board) {
      await db.transaction(user,async tx=>{
        await tx.run('DELETE FROM lesson_materials WHERE student=$1 AND ($2::text IS NULL OR board=$2)',user,board);
        await tx.run('DELETE FROM lessons WHERE student=$1 AND ($2::text IS NULL OR board=$2)',user,board);
        await tx.run('DELETE FROM cli_boards WHERE student=$1 AND ($2::text IS NULL OR board=$2)',user,board);
      });
    },
    watch:(id,on)=>on ? db.run('INSERT INTO lesson_watch(binding) VALUES($1) ON CONFLICT DO NOTHING',id)
      :db.run('DELETE FROM lesson_watch WHERE binding=$1',id),
    due:()=>db.one(`SELECT b.*,w.snapshot FROM lesson_watch w JOIN cli_boards b ON b.id=w.binding WHERE due<=$1 ORDER BY due LIMIT 1`,Date.now()),
    retry:(id)=>db.run("UPDATE lesson_watch SET due=$1,error='Не удалось проверить уроки. Повторим позже.' WHERE binding=$2",Date.now()+900000,id)
  };
}
