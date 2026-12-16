import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {connection} from './local-postgres.mjs';
import {database} from '../server/database.mjs';

const tables = ['users','cards','imports','reviews','study_days','matched_pairs','boards','cli_boards',
  'cli_seen','daily_correct','daily_goals','game_days','game_runs','freezes'];
const digest = row => createHash('sha256').update(JSON.stringify(row)).digest('hex');
const quote = key => '"'+key.replaceAll('"','""')+'"';

// Never merge two independent account databases. A failure rolls back the whole copy.
export async function migrate(source,config) {
  const db = await database(config);
  try {
    return await db.transaction(null,async tx=>{
      await tx.query('LOCK TABLE '+tables.join(',')+' IN ACCESS EXCLUSIVE MODE');
      source.exec('BEGIN');
      try {
        if (source.prepare('PRAGMA foreign_key_check').get()) throw new Error('В SQLite нарушены связи между записями.');
        const available = source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r=>r.name);
        if (!available.includes('users') || available.some(t=>!tables.includes(t))) throw new Error('Неизвестная схема SQLite.');
        for (const table of tables) {
          if (await tx.one('SELECT 1 FROM '+table+' LIMIT 1')) throw new Error('Целевая база не пустая. Перенос отменён.');
        }
        const counts={};
        for (const table of tables.filter(t=>available.includes(t))) {
          const original=source.prepare('PRAGMA table_info('+table+')').all().map(r=>r.name);
          const fields=original.map(name=>name==='user'?'user_id':name);
          const target=await tx.all("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1",table);
          if (fields.some(f=>!target.some(c=>c.column_name===f))) throw new Error('Несовместимые поля '+table);
          const cols=fields.map(quote).join(',');
          const expected=[];
          const insert = batch => tx.run('INSERT INTO '+table+' ('+cols+') VALUES '+batch.map((row,i)=>
            '('+row.map((_,j)=>'$'+(i*fields.length+j+1)).join(',')+')').join(','),...batch.flat());
          let batch=[];
          for (const row of source.prepare('SELECT * FROM '+table+' ORDER BY rowid').iterate()) {
            const values=original.map(k=>row[k]);
            expected.push(digest(values));
            batch.push(values);
            if (batch.length===500) { await insert(batch); batch=[]; }
          }
          if (batch.length) await insert(batch);
          const rows=await tx.all('SELECT '+cols+' FROM '+table);
          const actual=rows.map(r=>digest(fields.map(k=>r[k]))).sort();
          if (actual.length!==expected.length || expected.sort().some((hash,i)=>hash!==actual[i]))
            throw new Error('Не совпали данные '+table);
          counts[table]=rows.length;
          if (table==='cli_seen' && !fields.includes('pending'))
            await tx.run("UPDATE cli_seen SET pending=1 WHERE binding IN (SELECT id FROM cli_boards WHERE frame_id='')");
        }
        const {next}=await tx.one('SELECT COALESCE(MAX(id),0)+1 AS next FROM cards');
        await tx.query('ALTER TABLE cards ALTER COLUMN id RESTART WITH '+next);
        return counts;
      } finally { source.exec('ROLLBACK'); }
    });
  } finally { await db.close(); }
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const path=process.argv[2];
  if (!path || path.startsWith('--')) throw new Error('Укажи путь к SQLite и добавь --local для локальной базы.');
  const source=new DatabaseSync(path,{readOnly:true});
  try { console.log(await migrate(source,await connection(process.argv.includes('--local')))); }
  finally { source.close(); }
}
