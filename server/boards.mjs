import { randomUUID } from 'node:crypto';
import { ApiError } from './deepseek.mjs';

export function boardFromLink(input) {
  if (typeof input === 'string' && input.length <= 4096 && URL.canParse(input)) {
    const url = new URL(input);
    const match = /^\/(?:board|share\/b)\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/?$/i.exec(url.pathname);
    if (url.origin === 'https://app.holst.so' && !url.username && !url.password && match) return match[1].toLowerCase();
  }
  throw new ApiError(400, 'Вставь ссылку на доску Holst вида /board/… или /share/b/…');
}

export function boardStore(db) {
  return {
    list: user => db.all('SELECT id,board,student,approved,last_sync,sync_ok,added FROM boards WHERE student=$1 AND approved=1 ORDER BY sort_id DESC',user),
    request(user,board) {
      return db.transaction(user,async tx=>{
        const prior=await tx.one('SELECT id FROM boards WHERE student=$1 AND board=$2 AND approved=1',user,board);
        if (prior) return prior;
        const id=randomUUID();
        try {
          await tx.run(`INSERT INTO boards(id,board,student,approved) VALUES ($1,$2,$3,1)
            ON CONFLICT(student,board) DO UPDATE SET id=excluded.id,approved=1`,id,board,user);
        } catch(e) {
          if (e.code==='23505') throw new ApiError(409,'Доска уже подключена.');
          throw e;
        }
        return {id};
      });
    },
    async remove(user,id) {
      if (!await db.run('DELETE FROM boards WHERE student=$1 AND id=$2',user,id))
        throw new ApiError(404,'Доска не найдена.');
      return {ok:true};
    },
    queue: user => db.all('SELECT id AS binding,board AS "boardId" FROM boards WHERE student=$1 AND approved=1 ORDER BY last_sync NULLS FIRST,sort_id',user),
    resolve: async (id,board) => (await db.one('SELECT student FROM boards WHERE id=$1 AND board=$2 AND approved=1',id,board))?.student,
    heartbeat: (id,ok,added) => db.run('UPDATE boards SET last_sync=$1,sync_ok=$2,added=$3 WHERE id=$4',Date.now(),Number(ok),Number.isSafeInteger(added)?added:0,id),
  };
}
