import {framePreview,frameLayout,previewAssets} from './frame-preview.mjs';
import {lessons} from './lessons.mjs';
import {vault} from './holst-vault.mjs';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ApiError, imageUrl } from './deepseek.mjs';
import { boardFromLink } from './boards.mjs';

const run = promisify(execFile);
const hash = s => createHash('sha256').update(s).digest('hex');
const unavailable = () => new ApiError(502, 'Holst недоступен. Проверь доступ к доске или войди заново.');
const busy = () => new ApiError(409, 'Дождись завершения текущей операции Holst.');

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const missingFrame = () => new ApiError(404, 'Фрейм не найден. Проверь точное название или ссылку на фрейм.');

async function listFrames(client,user,board,keepSnapshot=false) {
  const frames = [];
  for await (const page of client.pages(user,board,{framesOnly:true,keepSnapshot})) {
    for (const obj of page) {
      if (obj.kind === 'frame' && uuid.test(obj.id))
        frames.push({id:obj.id,title:obj.text?.trim() || 'Без названия',x:obj.x,y:obj.y});
    }
  }
  const number=f=>Number(f.title.match(/\d+/)?.[0] ?? -1);
  return frames.sort((a,b) => number(b)-number(a) || b.title.localeCompare(a.title,'ru',{numeric:true}));
}

async function resolveFrame(client, user, board, input, cached) {
  if (input === undefined || input === '') return null;
  if (typeof input !== 'string' || !input.trim() || input.length > 4096)
    throw new ApiError(400, 'Укажи название или ссылку на фрейм.');
  let query = input.trim().toLowerCase();
  if (/^https?:/i.test(query)) {
    if (boardFromLink(input.trim()) !== board) throw new ApiError(400, 'Ссылка на фрейм ведёт на другую доску.');
    query = new URL(input.trim()).searchParams.get('objectId')?.toLowerCase();
    if (!uuid.test(query)) throw new ApiError(400, 'Скопируй ссылку на сам фрейм с objectId.');
  }
  const frames = cached ?? await listFrames(client,user,board);
  const [match,duplicate] = frames.filter(f => (uuid.test(query) ? f.id : f.title).toLowerCase() === query);
  if (duplicate) throw new ApiError(409, 'Есть несколько фреймов с этим названием. Вставь ссылку на нужный фрейм.');
  if (!match) throw missingFrame();
  return match;
}

// --frame is a spatial query. Adjacent frames can overlap its rectangle.
// Follow parent IDs across page boundaries, including groups inside the frame.
// Free stickers can sit just outside a lesson. Never assign a tie to either lesson.
function stickerGap(sticker, frame) {
  const center = sticker.x + sticker.width / 2;
  if (!(center >= frame.x && center < frame.x + frame.width)) return Infinity;
  return Math.max(0, frame.y - sticker.y - sticker.height, sticker.y - frame.y - frame.height);
}

function childIndex(nodes) {
  const children = new Map();
  for (const obj of nodes.values()) {
    if (!obj.parent) continue;
    if (!children.has(obj.parent)) children.set(obj.parent, []);
    children.get(obj.parent).push(obj);
  }
  return children;
}

export function frameContents(nodes, frameId, nearby = false, children=childIndex(nodes)) {
  if (nodes.get(frameId)?.kind !== 'frame') throw missingFrame();
  const queue = [frameId], result = [];
  const visited = new Set(queue);
  for (const parent of queue) {
    for (const child of children.get(parent) || []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      queue.push(child.id);
      result.push(child);
    }
  }
  if (nearby) {
    const target = nodes.get(frameId);
    const others = [...nodes.values()].filter(o => o.kind === 'frame' && o.id !== frameId);
    for (const o of nodes.values()) {
      if (o.kind !== 'sticker' || o.parent || !(o.height > 0)) continue;
      const gap = stickerGap(o,target);
      if (gap <= Math.min(o.height, 300) && !others.some(f => stickerGap(o,f) <= gap))
        result.push(o);
    }
  }
  return result;
}

export function cliClient(root, binary = 'holst', prefix = [], key, runtime) {
  const sessions=vault(root,key,runtime);
  const home = user => resolve(root, hash(user));
  const options = dir => ({ env: { PATH: process.env.PATH, HOME: dir, HOLST_HOME: dir,
    XDG_CACHE_HOME: resolve(dir, 'cache'), LANG: 'en_US.UTF-8' } });
  const args = (dir, rest) => [...prefix, '--home', dir, ...rest];
  async function command(user, rest, maxBuffer = 32 * 1024 * 1024) {
    try {
      const { stdout } = await sessions.run(hash(user),dir=>run(binary, args(dir, rest), {
        ...options(dir), encoding: 'buffer', timeout: 90000, killSignal: 'SIGKILL', maxBuffer,
      }));
      return stdout;
    } catch (e) {
      if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new ApiError(413, 'Слишком большой ответ Holst.');
      throw unavailable();
    }
  }
  // The next preview can reuse the CLI board cache. The vault removes the session
  // file immediately after each command, independently of this short-lived cache.
  const snapshots=new Map();
  // Keep only drawable parts, never the CLI session or full board. Replace atomically.
  const indexes=new Map();
  const scope=(user,board)=>hash(user)+':'+board;
  function cachePreviews(user,board,nodes) {
    const children=childIndex(nodes), layouts=new Map();
    const id=scope(user,board);
    indexes.delete(id);
    try { sessions.clearIndex(hash(user)); } catch {}
    let bytes=0;
    for(const frame of nodes.values()) {
      if(frame.kind!=='frame') continue;
      const layout=frameLayout(frame,frameContents(nodes,frame.id,false,children));
      if(!layout) continue;
      const json=JSON.stringify(layout);
      bytes+=Buffer.byteLength(json);
      if(bytes>4*1024*1024) return;
      layouts.set(frame.id,json);
    }
    const until=Date.now()+86400000;
    remember(id,{layouts,until});
    try {
      const bytes=Buffer.from(JSON.stringify({until,layouts:[...layouts]}));
      if(bytes.length<6*1024*1024) sessions.saveIndex(hash(user),board,bytes);
    } catch { /* The in-memory copy remains usable on read-only storage. */ }
  }
  function remember(id,entry) {
    if(indexes.size>=8) indexes.delete(indexes.keys().next().value);
    indexes.set(id,entry);
    return entry;
  }
  function index(user,board) {
    const id=scope(user,board);
    const entry=indexes.get(id);
    if(entry?.until>Date.now()) return entry;
    indexes.delete(id);
    try {
      const bytes=sessions.readIndex(hash(user),board);
      if(!bytes) return;
      const {layouts,until}=JSON.parse(bytes);
      if(until>Date.now()) return remember(id,{layouts:new Map(layouts),until});
      sessions.clearIndex(hash(user));
    } catch { /* Missing, different board or unreadable cache. */ }
  }
  function dropSnapshot(user) {
    clearTimeout(snapshots.get(user)?.timer);
    snapshots.delete(user);
    rmSync(sessions.work(hash(user)),{recursive:true,force:true});
  }
  function retainSnapshot(user,board,readAt=Date.now()) {
    const timer=setTimeout(()=>dropSnapshot(user),120000).unref();
    snapshots.set(user,{board,readAt,timer});
  }
  const pending = new Map();
  const cooldown = new Map();
  const retryAfterMs = key => Math.max(0, (cooldown.get(key) ?? 0) - Date.now());
  const connected = user => sessions.has(hash(user));
  function cancel(user) {
    const p = pending.get(user);
    if (p) {
      pending.delete(user);
      p.child.kill('SIGKILL');
    }
  }
  return {
    connected,
    cachePreviews,
    hasPreviews:(user,board)=>Boolean(index(user,board)),
    cachedPreview:(user,board,frame)=>index(user,board)?.layouts.get(frame),
    forgetPreviews(user,board) {
      indexes.delete(scope(user,board));
      sessions.clearIndex(hash(user));
    },
    waiting: user => pending.has(user),
    retryAfterMs,
    close() { for (const user of pending.keys()) cancel(user); for(const user of snapshots.keys()) dropSnapshot(user); },
    dropSnapshot,
    async start(user, email) {
      if (typeof email !== 'string' || email.length > 254 || !/^[^\s@\x00-\x1f-][^\s@\x00-\x1f]*@[^\s@\x00-\x1f]+\.[^\s@\x00-\x1f]+$/.test(email))
        throw new ApiError(400, 'Проверь адрес почты.');
      if (connected(user)) throw new ApiError(409, 'Сначала выйди из Holst.');
      const now = Date.now();
      for (const [key, until] of cooldown) if (until <= now) cooldown.delete(key);
      const address = hash(email.toLowerCase());
      const remaining = Math.max(retryAfterMs(user), retryAfterMs(address));
      if (remaining) {
        const error = new ApiError(429, 'Код уже запрошен. Дождись окончания таймера.');
        error.retryAfterMs = remaining;
        throw error;
      }
      if (pending.size >= 16 || cooldown.size >= 120)
        throw new ApiError(429, 'Слишком много запросов. Попробуй чуть позже.');
      cooldown.set(user, now + 60000);
      cooldown.set(address, now + 60000);
      cancel(user);
      mkdirSync(root, { recursive: true, mode: 0o700 });
      const dir = sessions.work('.login-' + randomUUID());
      mkdirSync(dir, { mode: 0o700 });
      // In redirected mode the CLI reads one line from stdin and prints no prompt beforehand.
      const child = spawn(binary, args(dir, ['auth','login','--email',email,'-o','json']),
        { ...options(dir), stdio: ['pipe','ignore','ignore'], timeout: 300000, killSignal: 'SIGKILL' });
      child.stdin.on('error', () => {});
      const p = { child };
      pending.set(user, p);
      p.done = new Promise(finish => {
        child.on('error', () => {});
        child.once('close', code => {
          const current = pending.get(user) === p;
          if (current) pending.delete(user);
          let ok = false;
          try {
            if (current && p.sent && code === 0 && existsSync(resolve(dir, 'session'))) {
              sessions.clearIndex(hash(user));
              for(const id of indexes.keys()) if(id.startsWith(hash(user)+':')) indexes.delete(id);
              sessions.saveLogin(hash(user),dir);
              ok = true;
            }
          } catch { /* Never expose session paths or CLI output. */ }
          rmSync(dir, { recursive: true, force: true });
          finish(ok);
        });
      });
      await Promise.race([p.done, new Promise(r => setTimeout(r, 1200))]);
      if (pending.get(user) !== p) {
        const error = new ApiError(502, 'Не удалось начать вход. Проверь почту и установку holst-cli.');
        error.retryAfterMs = retryAfterMs(user);
        throw error;
      }
    },
    async confirm(user, code) {
      const p = pending.get(user);
      if (!p || p.sent) throw new ApiError(409, 'Запроси новый код Holst.');
      if (typeof code !== 'string' || !/^[0-9]{4,10}$/.test(code)) throw new ApiError(400, 'Введи код из письма.');
      p.sent = true;
      p.child.stdin.end(code + '\n');
      if (!await p.done) throw new ApiError(400, 'Вход не удался. Проверь код или запроси новый.');
    },
    async logout(user) {
      for(const id of indexes.keys()) if(id.startsWith(hash(user)+':')) indexes.delete(id);
      cancel(user);
      dropSnapshot(user);
      if (connected(user)) await command(user, ['auth','logout']).catch(() => {});
      rmSync(sessions.work(hash(user)), { recursive:true, force:true });
      rmSync(home(user), { recursive: true, force: true });
    },
    async boardNames(user,ids) {
      return sessions.run(hash(user),async dir=>{
        const {stdout}=await run(binary,args(dir,['board','show',...ids,'-o','json']),{
          ...options(dir),timeout:90000,maxBuffer:2*1024*1024,killSignal:'SIGKILL'
        }).catch(e=>{
          // A partial response still includes the accessible boards.
          if (e.stdout) return e;
          throw unavailable();
        });
        return JSON.parse(stdout).boards;
      },{readOnly:true});
    },
    async quickPreview(user,board,frame) {
      const saved=snapshots.get(user);
      if (saved?.board!==board) return null;
      clearTimeout(snapshots.get(user)?.timer);
      snapshots.delete(user);
      try {
        const result=await command(user,['object','ls',board,'--offline','--frame',frame,'--padding','0',
          '--limit','1500','--text-format','plain','-o','json'],8*1024*1024);
        const page=JSON.parse(result);
        if(page.board!==board || page.next!=null) return null;
        const nodes=new Map(page.objects.map(o=>[o.id,o]));
        return await framePreview(nodes.get(frame),frameContents(nodes,frame));
      } finally { retainSnapshot(user,board,saved.readAt); }
    },
    async snapshot(user,board,frame) {
      const saved=snapshots.get(user);
      clearTimeout(snapshots.get(user)?.timer);
      snapshots.delete(user);
      try {
        const png=await command(user,['board','snap',board,'-','--frame',frame,'--picture-format','png',
          '--max-side','1600','--padding','0'],6*1024*1024);
        if (png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a') throw unavailable();
        return 'data:image/png;base64,'+png.toString('base64');
      } finally { retainSnapshot(user,board,saved?.board===board?saved.readAt:0); }
    },
    async *pages(user, board, { framesOnly = false, frameId = '', nearby = false, keepSnapshot=false, reuse=false } = {}) {
      const saved=snapshots.get(user);
      let cached=Boolean(reuse && frameId && saved?.board===board && Date.now()-saved.readAt<120000);
      if (cached) {
        clearTimeout(saved.timer);
        snapshots.delete(user);
      } else dropSnapshot(user);
      let complete=false,readAt=0;
      const scope = framesOnly ? ['-k','frame'] : frameId ? ['--frame',frameId,'--padding',nearby ? '1500' : '0'] : [];
      const nodes = new Map();
      // Use one refreshed snapshot for pagination and for object get --offline.
      let offset = 0;
      try {
        while (true) {
          const read=flag=>command(user, ['object','ls',board,flag, ...scope,
            '--offset',String(offset),'--limit','1500','--text-format',framesOnly ? 'plain' : 'markdown','-o','json'], 8 * 1024 * 1024);
          let bytes;
          try { bytes=await read(offset || cached ? '--offline' : '--refresh'); }
          catch(error) {
            if (!cached || offset || error.status!==502) throw error;
            cached=false;
            bytes=await read('--refresh');
          }
          let page;
          try { page = JSON.parse(bytes); } catch { throw unavailable(); }
          if (page?.board !== board || !Array.isArray(page.objects) || page.from !== offset ||
              (page.next != null && (!page.objects.length || page.next !== offset + page.objects.length)))
            throw unavailable();
          if (frameId) {
            for (const obj of page.objects) nodes.set(obj.id,obj);
          } else yield page.objects;
          if (page.next == null) break;
          offset = page.next;
        }
        readAt=cached?saved.readAt:Date.now();
        if (framesOnly && keepSnapshot) {
          // Reuse the local CLI database from --refresh, without a second Holst request.
          try {
            const data=await command(user,['object','ls',board,'--offline','--limit','0',
              '--text-format','plain','-o','json'],16*1024*1024);
            const page=JSON.parse(data);
            if(page.board===board && page.next==null)
              cachePreviews(user,board,new Map(page.objects.map(o=>[o.id,o])));
          } catch { indexes.delete(scope(user,board)); } // Optional acceleration.
        }
        if (frameId) yield frameContents(nodes,frameId,nearby);
        complete=true;
      } finally {
        if (keepSnapshot && complete) retainSnapshot(user,board,readAt);
        else await rm(sessions.work(hash(user)), { recursive:true, force:true, maxRetries:3 });
      }
    },
    async image(user, board, id) {
      const bytes = await command(user, ['object','get',board,'--object',id,'-','--offline'], 5242880);
      const type = ({255:'jpeg',137:'png',71:'gif',82:'webp'})[bytes[0]];
      return imageUrl('data:image/' + type + ';base64,' + bytes.toString('base64'));
    },
  };
}

export function materials(objects) {
  const result = new Map();
  for (const obj of objects) {
    if (!/^[a-f0-9-]{36}$/i.test(obj.id)) continue;
    if (obj.kind === 'image' && obj.file?.url) {
      result.set(hash('image:' + obj.file.url.split('?')[0]), { id: obj.id });
    } else if (['text','sticker','shape'].includes(obj.kind) && typeof obj.text === 'string') {
      for (const value of obj.text.trim().match(/[\s\S]{1,8000}/g) || []) {
        if (!/[a-z]/i.test(value)) continue;
        const digest=hash('text:' + value);
        if (obj.kind==='sticker') result.set(digest,{value,sticker:true});
        else if (!result.has(digest)) result.set(digest,{value});
      }
    }
  }
  return result;
}

export function cliStore(db) {
  return {
    list: user => db.all(`SELECT w.binding IS NOT NULL AS watching,w.error AS watch_error,b.id,b.student,b.board,b.board_name,b.name_retry_at,b.last_sync,b.added,b.error,b.frame_id,b.frame_title,b.processed,b.nearby, (SELECT count(*) FROM cli_seen WHERE binding=b.id AND pending=1) AS remaining
      FROM cli_boards b LEFT JOIN lesson_watch w ON w.binding=b.id WHERE student=$1 ORDER BY b.sort_id DESC`,user),
    frameList:id=>db.one('SELECT frames,updated FROM holst_frame_lists WHERE binding=$1',id),
    cacheFrames:(id,frames)=>db.run(`INSERT INTO holst_frame_lists(binding,frames,updated) VALUES($1,$2,$3)
      ON CONFLICT(binding) DO UPDATE SET frames=excluded.frames,updated=excluded.updated`,id,JSON.stringify(frames),Date.now()),
    async updateNames(user,rows,names) {
      for (const board of new Set(rows.map(r=>r.board))) {
        const name=names.find(n=>n.id===board && typeof n.name==='string')?.name.trim().slice(0,250);
        await db.run(`UPDATE cli_boards SET board_name=coalesce($1,board_name),name_retry_at=$2
          WHERE student=$3 AND id=ANY($4::text[]) AND board=$5`,name||null,Date.now()+(name?21600000:300000),user,rows.map(r=>r.id),board);
      }
    },
    attach(user,board,keys,frame,nearby=false) {
      return db.transaction(user,async tx=>{
        const id=randomUUID();
        const created=await tx.run(`INSERT INTO cli_boards(id,student,board,last_sync,frame_id,frame_title,nearby)
          VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
          id,user,board,Date.now(),frame?.id||'',frame?.title||null,Number(nearby));
        if (!created) throw new ApiError(409,'Подключение уже существует.');
        await tx.run('INSERT INTO cli_seen(binding,digest,pending) SELECT $1,unnest($2::text[]),1',id,[...keys]);
        return id;
      });
    },
    setNearby: (user,id,on) => db.run("UPDATE cli_boards SET nearby=$1 WHERE student=$2 AND id=$3 AND frame_id<>''",Number(on),user,id),
    async markers(id) {
      const rows=await db.all('SELECT digest,pending FROM cli_seen WHERE binding=$1',id);
      return new Map(rows.map(row=>[row.digest,row.pending]));
    },
    mark: (id,key) => db.run(`INSERT INTO cli_seen(binding,digest,pending) VALUES($1,$2,0)
      ON CONFLICT(binding,digest) DO UPDATE SET pending=0`,id,key),
    completeHistory: id => db.run('UPDATE cli_seen SET pending=0 WHERE binding=$1 AND pending=1',id),
    finish: (id,added,error,processed) => db.run('UPDATE cli_boards SET last_sync=$1,added=$2,error=$3,processed=$4 WHERE id=$5',Date.now(),added,error,processed,id),
    remove: (user,id) => db.run('DELETE FROM cli_boards WHERE student=$1 AND id=$2',user,id),
    clear: user => db.run('DELETE FROM cli_boards WHERE student=$1',user),
  };
}

export function cliService(client, store, importSource, canImport, extract) {
  const lesson=extract && lessons(store,client,extract);
  const jobs=new Map();
  const lookingUp=new Set();
  const loadAsset=previewAssets();
  async function authorizedBoard(user,body) {
    const row=(await db.list(user)).find(b=>b.id===body.id);
    const pick=picks.get(user);
    if (!row || !client.connected(user) || pick?.board!==row.board || pick.expires<=Date.now() ||
        !pick.frames.some(f=>f.id===body.frame)) throw new ApiError(403,'Открой список фреймов заново.');
    return row.board;
  }
  let polling=false;
  async function tick() {
    if (!lesson || stopped || polling || active.size>=4) return;
    polling=true;
    try {
      const row=await lesson.due();
      if (!row || active.has(row.student) || stopped) return;
      try {
        await exclusive(row.student,'watch',async()=>{
          if (!client.connected(row.student)||!canImport(row.student)) throw unavailable();
          await lesson.poll(row,{processed:0,cancelled:()=>stopped});
        });
      } catch {
        if (!stopped) await lesson.retry(row.id);
      }
    } finally { polling=false; }
  }
  const timer=lesson && setInterval(()=>tick().catch(()=>console.error('Ошибка проверки уроков')),30000).unref();

  const db = store.cli;
  const active = new Map();
  const progress = new Map();
  const picks = new Map();
  let stopped = false;
  async function exclusive(user, id, work) {
    if (active.has(user) || active.size >= 4) throw busy();
    active.set(user,id);
    try { return await work(); } finally { active.delete(user); }
  }
  async function sync({ id, board, student, frame_id, nearby }, mode, limit) {
    const history = mode !== 'sync';
    let added = 0, error = null;
    const job = { processed:0, history, cancelling:false };
    progress.set(id, job);
    const interrupted = () => stopped || job.cancelling || job.processed >= limit;
    try {
      const deck = store.personalDeck(student);
      const markers = await db.markers(id);
      for await (const page of client.pages(student, board, { frameId:frame_id, nearby:Boolean(nearby) })) {
        if (interrupted()) break;
        for (const [key, item] of materials(page)) {
          if (interrupted()) break;
          if (mode === 'all' ? markers.get(key) === 0 : history ? markers.get(key) !== 1 : markers.has(key)) continue;
          let source;
          if (item.id) {
            try {
              source = { type:'image', value: await client.image(student, board, item.id) };
            } catch (e) {
              if (![400,413].includes(e.status)) throw e;
              error = 'Часть изображений пропущена. Поддерживаются JPG, PNG, WebP и GIF до 5 МБ.';
              if (!stopped) { await db.mark(id,key); markers.set(key,0); job.processed++; }
              continue;
            }
          } else source = { type:'text', value:item.value };
          if (interrupted()) break;
          const result = await importSource(deck, source, 'holst', 'holst:' + deck,
            () => { if (stopped) throw busy(); });
          if (stopped) break;
          added += result.added;
          await db.mark(id,key); markers.set(key,0);
          job.processed++;
        }
        if (interrupted()) break;
      }
      if (history && !interrupted()) await db.completeHistory(id);
      if (job.cancelling) error = 'Остановлено. Уже добавленные карточки сохранены.';
    } catch (e) {
      error = e instanceof ApiError ? e.message : unavailable().message;
    }
    progress.delete(id);
    if (!stopped) await db.finish(id,added,error,job.processed);
  }
  return {
    tick,
    close() { clearInterval(timer); stopped = true; client.close(); },
    async state(user) {
      return { watchMinutes: lesson?.watchMinutes, ...lesson && await lesson.state(user), lessonJob:jobs.get(user), connected: client.connected(user), waiting: client.waiting(user), enabled: canImport(user),
        retryAfterMs: client.retryAfterMs?.(user) ?? 0,
        boards: (await db.list(user)).map(row => ({ ...row, running: active.get(user) === row.id, ...progress.get(row.id) })) };
    },
    async post(user, action, body) {
      if (action==='preview-layout' || action==='preview-image') {
        const board=await authorizedBoard(user,body);
        const json=client.cachedPreview?.(user,board,body.frame);
        if(!json) return {miss:true};
        const {addresses,...layout}=JSON.parse(json);
        const version=hash(json);
        if(action==='preview-layout') return {layout,version,count:addresses.length};
        const i=body.index;
        if(body.version!==version || !Number.isInteger(i) || i<0 || i>=addresses.length)
          return {miss:true};
        return {image:await loadAsset(body.id,addresses[i])};
      }
      if (action==='names' && client.boardNames && client.connected(user)) {
        if (lookingUp.has(user) || lookingUp.size>=4) throw busy();
        lookingUp.add(user);
        try {
          const rows=(await db.list(user)).filter(r=>r.name_retry_at<=Date.now() && uuid.test(r.board));
          if(rows.length) {
            const ids=[...new Set(rows.map(r=>r.board))];
            const names=await client.boardNames(user,ids).catch(()=>[]);
            await db.updateNames(user,rows,Array.isArray(names)?names:[]);
          }
          return {names:(await db.list(user)).map(({id,board_name,name_retry_at})=>({id,board_name,name_retry_at}))};
        } finally { lookingUp.delete(user); }
      }
      if (lesson && action==='analysis-status') {
        const job=jobs.get(user);
        if (!job || job.id!==body.id) throw new ApiError(404,'Открой подборку в профиле.');
        return job;
      }
      if (lesson && action==='preview') return lesson.preview(user,body.id);
      if (lesson && action==='cancel-analysis') {
        const job=jobs.get(user);
        if (job?.running && job.id===body.id) job.cancel=true;
        return {ok:true};
      }
      if (lesson && action==='analyze') {
        const row=(await db.list(user)).find(b=>b.id===body.id);
        const pick=picks.get(user);
        const frame=pick?.board===row?.board && pick?.frames.find(f=>f.id===body.frame);
        if (!row || !frame || !client.connected(user) || !canImport(user)) throw new ApiError(400,'Выбери фрейм заново.');
        if (active.has(user)||active.size>=4) throw busy();
        const job={id:randomUUID(),title:frame.title,running:true,processed:0,cancelled:()=>stopped||job.cancel};
        jobs.set(user,job);
        exclusive(user,'analysis',async()=>{
          for await (const page of client.pages(user,row.board,{frameId:frame.id,nearby:body.nearby===true,reuse:true,keepSnapshot:true})) {
            await lesson.analyze(user,row.board,frame,materials(page),job);
          }
        }).catch(e=>{job.error=e instanceof ApiError?e.message:unavailable().message;}).finally(()=>{
          job.running=false;
          setTimeout(()=>{if(jobs.get(user)===job)jobs.delete(user);},600000).unref();
        });
        return {id:job.id};
      }
      if (action === 'stop') {
        const job = progress.get(body.id);
        if (!job || active.get(user) !== body.id) throw new ApiError(404, 'Импорт уже завершён.');
        job.cancelling = true;
        return { ok:true };
      }
      if (['sync','history','all'].includes(action)) {
        const row = (await db.list(user)).find(x => x.id === body.id);
        if (!row || !client.connected(user) || !canImport(user)) throw new ApiError(403, 'Проверь подключение Holst и доступ к ИИ.');
        if (active.has(user) || active.size >= 4) throw busy();
        if (action === 'all' && (row.frame_id || body.confirmed !== true))
          throw new ApiError(400,'Подтверди импорт всей доски.');
        const history = action === 'history';
        if (history && (row.frame_id || !row.remaining || !Number.isSafeInteger(body.limit) ||
            body.limit < 1 || body.limit > row.remaining))
          throw new ApiError(400, 'Проверь количество материалов для импорта.');
        if (action === 'sync' && row.added !== null && Date.now() - row.last_sync < 30000) throw new ApiError(429, 'Повтори через 30 секунд.');
        exclusive(user,row.id,() => sync(row, action, history ? body.limit : Infinity)).catch(() => {});
        return { ok:true };
      }
      return exclusive(user,action,async () => {
        if (lesson) {
          if (action==='save'||action==='skip') return lesson.decide(user,body,action==='skip');
          if (action==='undo') return lesson.undo(user,body.id);
          if (action==='watch'||action==='disconnect') {
            const row=(await db.list(user)).find(b=>b.id===body.id);
            if (!row) throw missingFrame();
            if (action==='disconnect') {
              client.dropSnapshot?.(user);
              client.forgetPreviews?.(user,row.board);
              await lesson.forget(user,row.board);
              picks.delete(user);
              jobs.delete(user);
            } else {
              if (typeof body.enabled!=='boolean'||(body.enabled&&!canImport(user))) throw unavailable();
              await lesson.watch(row.id,body.enabled);
            }
            return {ok:true};
          }
          if (action==='connect') {
            if (!client.connected(user)) throw unavailable();
            const board=boardFromLink(body.url);
            const current=await db.list(user);
            if (current.some(r=>r.board===board)) throw new ApiError(409,'Доска уже подключена.');
            if (current.length>=20) throw new ApiError(409,'Отключи одну из досок.');
            const frames=await listFrames(client,user,board,true);
            const id=await db.attach(user,board,[]);
            await db.cacheFrames(id,frames);
            if (body.watch==='on' && canImport(user)) await lesson.watch(id,true);
            return {ok:true};
          }
        }
        if (action === 'start') await client.start(user,body.email);
        else if (action === 'confirm') await client.confirm(user,body.code);
        else if (action === 'logout') { await client.logout(user); picks.delete(user); jobs.delete(user); if (lesson) await lesson.forget(user,null); else await db.clear(user); }
        else if (action === 'remove' && typeof body.id === 'string') await db.remove(user,body.id);
        else if (action === 'nearby') {
          if (typeof body.enabled !== 'boolean' || typeof body.id !== 'string' ||
              !await db.setNearby(user,body.id,body.enabled)) throw missingFrame();
        } else if (action==='snapshot') {
          const board=await authorizedBoard(user,body);
          if (body.quick===true && client.quickPreview) {
            const layout=await client.quickPreview(user,board,body.frame).catch(()=>null);
            if(layout) return {layout};
          }
          return {image:await client.snapshot(user,board,body.frame)};
        } else if (action === 'frames') {
          const row = (await db.list(user)).find(x => x.id === body.id);
          if (!row || !client.connected(user)) throw new ApiError(403,'Проверь подключение доски.');
          const saved=body.cached===true && await db.frameList(row.id);
          const frames=saved?.frames ?? await listFrames(client,user,row.board,true);
          if(!saved) await db.cacheFrames(row.id,frames);
          const pick = {board:row.board,frames,expires:Date.now()+600000};
          picks.set(user,pick);
          setTimeout(() => { if (picks.get(user) === pick) picks.delete(user); },600000).unref();
          if (lesson && body.history) {
            const stats=await lesson.history(user,row.board);
            const legacy=await db.list(user);
            return {refresh:Boolean(saved && (Date.now()-saved.updated>60000 || client.hasPreviews?.(user,row.board)===false)),frames:frames.map(f=>{
              const info=stats.find(x=>x.frame===f.id);
              const old=legacy.find(x=>x.board===row.board && x.frame_id===f.id);
              return {...f,added:(info?.added||0)+(old?.added||0),draft:info?.draft};
            })};
          }
          return {frames};
        } else if (action === 'attach') {
          if (!client.connected(user)) throw new ApiError(403,'Сначала войди в Holst.');
          const board = boardFromLink(body.url);
          const current = (await db.list(user));
          if (current.length >= 20) throw new ApiError(409,'Сначала отключи одну из досок или фреймов.');
          const pick = picks.get(user);
          const cached = pick?.board === board && pick.expires > Date.now() && uuid.test(body.frame)
            && pick.frames.some(f => f.id === body.frame) ? pick.frames : null;
          const frame = await resolveFrame(client,user,board,body.frame,cached);
          if (current.some(x => x.board === board && x.frame_id === (frame?.id || '')))
            throw new ApiError(409,frame ? 'Этот фрейм уже подключён.' : 'Эта доска уже подключена.');
          const keys = new Set();
          // Explicitly selected frames import existing content on the first button press.
          if (!frame) {
            for await (const page of client.pages(user,board)) {
              for (const key of materials(page).keys()) keys.add(key);
            }
          }
          await db.attach(user,board,keys,frame,Boolean(frame && body.nearby === 'on'));
        } else throw new ApiError(400,'Неизвестное действие.');
        return { ok:true };
      });
    },
  };
}
