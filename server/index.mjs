import {securityLog} from './security.mjs';
import {sessionKey} from './holst-vault.mjs';
import {notifications} from './notifications.mjs';
import {telegramSupport} from './telegram-support.mjs';
import {connection} from '../scripts/local-postgres.mjs';
import { gapFor } from '../public/practice.js';
import { existsSync, createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { tinyPath, localSpeech } from './voice.mjs';
import { cliClient, cliService } from './holst-cli.mjs';
import { boardFromLink } from './boards.mjs';
import { createServer } from 'node:http';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDeepSeek, ApiError, cleanCard, english, imageUrl } from './deepseek.mjs';
import { openStore, normalize } from './store.mjs';
import { studyDay } from './streak.mjs';

const PATHS = new Map([
  ['/voice-device.js',['voice-device.js','text/javascript']],
  ['/voice-worker.js',['voice-worker.js','text/javascript']],
  ['/whisper.js',['whisper.js','text/javascript']],
  ['/whisper.wasm',['whisper.wasm','application/wasm']],
  ['/whisper-license.txt',['whisper-license.txt','text/plain']],
  ['/latin.woff2', ['latin.woff2', 'font/woff2']],
  ['/cyrillic.woff2', ['cyrillic.woff2', 'font/woff2']],
  ['/Onest-LICENSE.txt', ['Onest-LICENSE.txt', 'text/plain']],
  ['/', ['index.html', 'text/html']],
  ['/effects.js', ['effects.js', 'text/javascript']],
  ['/practice.js', ['practice.js', 'text/javascript']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
  ['/pip-cold.webp', ['pip-cold.webp', 'image/webp']],
  ['/pip.webp', ['pip.webp', 'image/webp']],
]);
const hash = value => createHash('sha256').update(value).digest('hex');
const safeEqual = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
  && timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

const photoHosts = ['t.me', 'telegram.org', 'cdn-telegram.org', 'telesco.pe'];
const photoSources = photoHosts.flatMap(host => ['https://' + host, 'https://*.' + host]).join(' ');

export function validateTelegram(raw, token, now = Date.now()) {
  if (!token || typeof raw !== 'string' || raw.length > 8192) return null;
  const fields = new URLSearchParams(raw);
  const pairs = [...fields];
  if (fields.size !== new Set(fields.keys()).size) return null;
  const received = fields.get('hash');
  const date = Number(fields.get('auth_date'));
  const age = Math.floor(now / 1000) - date;
  if (!/^[0-9a-f]{64}$/.test(received ?? '') || !Number.isSafeInteger(date) || age < -60 || age > 86_400) return null;
  const signed = pairs.filter(([key]) => key !== 'hash')
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => `${key}=${value}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  if (!safeEqual(received, createHmac('sha256', key).update(signed).digest('hex'))) return null;
  try {
    const user = JSON.parse(fields.get('user'));
    if (!Number.isSafeInteger(user?.id) || user.id < 1 || typeof user.first_name !== 'string') return null;
    const profile = { id: String(user.id), name: user.first_name.trim().slice(0, 80) || 'Пользователь' };
    if (typeof user.photo_url === 'string' && URL.canParse(user.photo_url)) {
      const photo = new URL(user.photo_url);
      if (photo.protocol === 'https:' && !photo.port && !photo.username && !photo.password &&
          photoHosts.some(host => photo.hostname === host || photo.hostname.endsWith('.' + host))) {
        profile.photoUrl = photo.href;
      }
    }
    return profile;
  } catch {
    return null;
  }
}

function respond(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req, max = 24_000) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw new ApiError(415, 'Ожидается JSON.');
  if (Number(req.headers['content-length'] ?? 0) > max) throw new ApiError(413, 'Слишком большой файл.');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > max) {
      req.resume();
      throw new ApiError(413, 'Слишком большой файл.');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new ApiError(400, 'Не удалось прочитать запрос.');
  }
}

function parseSource(body) {
  if (body.type === 'image') return { type: 'image', value: imageUrl(body.value) };
  if (body.type === 'text' && typeof body.value === 'string' && body.value.trim() && body.value.length <= 8000) {
    return { type: 'text', value: body.value.trim() };
  }
  throw new ApiError(400, 'Добавь фото или текст списка слов.');
}

export async function createApp({
  postgres, local = false, botToken, speech, ownerId, send, supportSecret,
  holstClient, bridgeOwner, holstToken, apiKey, model, extract = createDeepSeek({ apiKey, model }),
} = {}) {
  const store = await openStore(postgres ?? await connection(local));
  const security=securityLog(store.db);
  const alerts=notifications(store.db,{local,botToken,ownerId,send,streak:store.streak});
  const support = !local && telegramSupport({botToken,ownerId,secret:supportSecret});
  const activeImports = new Map();
  const deviceSpeech = Boolean((local || speech) && existsSync(tinyPath) && existsSync(new URL('../public/whisper.wasm',import.meta.url)));
  const speechCooldown=new Map();
  // Keep suggestions out of the dictionary until the user explicitly saves a card.
  const suggestions=new Map(), lookups=new Map(), usage=new Map();
  async function suggest(user,input) {
    if(!apiKey) throw new ApiError(503,'Автоперевод не настроен.');
    const term=typeof input==='string' ? input.trim().replace(/\s+/g,' ') : '';
    if(!english.test(term)) throw new ApiError(400,'Введи слово или выражение на английском.');
    const key=JSON.stringify([user,term]);
    if(suggestions.has(key)) return suggestions.get(key);
    if(lookups.has(key)) return lookups.get(key);
    const now=Date.now();
    for(const [id,bucket] of usage) if(bucket.until<=now) usage.delete(id);
    const bucket=usage.get(user) ?? {until:now+60000,count:0};
    if(bucket.count>=20 || lookups.size>=8) throw new ApiError(429,'Попробуй чуть позже или впиши перевод вручную.');
    bucket.count++;
    usage.set(user,bucket);
    const job=(async()=>{
      const results=await extract({type:'suggest',value:term});
      const choices=new Map();
      for(const entry of results) {
        const card=cleanCard(entry);
        if(!card || normalize(card.term)!==normalize(term)) continue;
        const key=normalize(card.translation);
        if(!choices.has(key)) choices.set(key,{translation:card.translation,example:card.example,ipa:card.ipa,phrasal:card.phrasal});
        if(choices.size===3) break;
      }
      const result={choices:[...choices.values()]};
      if(suggestions.size>=500) suggestions.delete(suggestions.keys().next().value);
      suggestions.set(key,result);
      return result;
    })();
    lookups.set(key,job);
    try { return await job; } finally { lookups.delete(key); }
  }
  async function importSource(deck, source, origin, bucket, verify = () => {}) {
    const fingerprint = hash(source.type + '\n' + source.value);
    const prior = await store.getImport(deck, fingerprint);
    if (prior) return { ...prior, added: 0, duplicate: true };
    const pending = activeImports.get(bucket);
    if (pending) {
      if (pending.fingerprint === fingerprint && pending.deck === deck) {
        return { ...await pending.job, added: 0, duplicate: true };
      }
      throw new ApiError(429, 'Предыдущий импорт ещё выполняется. Попробуй чуть позже.');
    }
    if (activeImports.size >= 4) throw new ApiError(429, 'Импорт занят. Попробуй чуть позже.');
    const job = (async () => {
      const cards = await extract(source);
      await verify();
      return store.importCards(deck, fingerprint, cards, origin);
    })();
    activeImports.set(bucket, { fingerprint, deck, job });
    try { return await job; } finally { activeImports.delete(bucket); }
  }

  const cli = holstClient && cliService(holstClient, store, importSource, () => Boolean(apiKey), extract);
  // A desktop session is private to its owner. Other accounts use their own Holst login.
  const owner = local ? 'local' : bridgeOwner;
  const bridgeEnabled = !cli && Boolean(owner && holstToken?.length >= 32);

  async function api(req, url) {
    const route = url.pathname;
    if (local && req.headers.host && (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host)
        || (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host))) {
      throw new ApiError(403, 'Открой Luma на этом компьютере.');
    }
    if (route === '/api/telegram/support') {
      if (!support) throw new ApiError(404, 'Страница не найдена.');
      if (req.method !== 'POST') throw new ApiError(405, 'Этот метод недоступен.');
      if (!support.authorized(req.headers['x-telegram-bot-api-secret-token'])) {
        throw new ApiError(401, 'Запрос не авторизован.');
      }
      return support.update(await readBody(req, 256000));
    }
    if (route === '/api/holst/queue' || route === '/api/holst/status' || route === '/api/holst/import' || route === '/api/holst/seen') {
      if (req.method !== 'POST') throw new ApiError(405, 'Этот метод недоступен.');
      if (!bridgeEnabled || !safeEqual(req.headers.authorization, `Bearer ${holstToken}`)) {
        throw new ApiError(401, 'Синхронизатор не авторизован.');
      }
      const payload = await readBody(req, route === '/api/holst/import' ? 7_100_000 : 30_000);
      if (route === '/api/holst/queue') {
        return { boards: await store.boards.queue(owner) };
      }
      const { boardId, binding } = payload;
      const denied = () => { throw new ApiError(403, 'Эта доска не подключена.'); };
      const verify = async () => {
        if (typeof boardId !== 'string' || typeof binding !== 'string' ||
            await store.boards.resolve(binding, boardId) !== owner) denied();
      };
      await verify();
      if (route === '/api/holst/status') {
        await store.boards.heartbeat(binding, payload.ok === true, payload.added);
        return { ok: true };
      }
      const deck = store.personalDeck(owner);
      if (route === '/api/holst/seen') {
        if (!Array.isArray(payload.fingerprints) || payload.fingerprints.length > 200 ||
          payload.fingerprints.some(x => typeof x !== 'string' || !/^[0-9a-f]{64}$/.test(x))) {
          throw new ApiError(400, 'Некорректный список материалов.');
        }
        return { known: await store.knownImports(deck,payload.fingerprints) };
      }
      return importSource(deck, parseSource(payload), 'holst', `holst:${deck}`, verify);
    }

    const user = local ? { id: 'local', name: 'Личный словарь' }
      : validateTelegram(req.headers['x-telegram-init-data'], botToken);
    if (!user) throw new ApiError(401, 'Открой Luma из меню бота в Telegram.');
    if (deviceSpeech && req.method==='GET' && route==='/api/speech/model') return tinyPath;
    await store.user(user.id, user.name);
    const zone=req.headers['x-luma-time-zone'];
    if(route.startsWith('/api/owner/')){
      if(!alerts.owner(user.id)) throw new ApiError(403,'Доступ только владельцу.');
      if(req.method==='GET'&&route==='/api/owner/stats') return {...await alerts.stats(),security:await security.list()};
      if(req.method==='POST'){
        if(!req.headers['content-type']?.startsWith('application/json') || req.headers['sec-fetch-site']==='cross-site')
          throw new ApiError(403,'Открой Luma заново.');
        const payload=await readBody(req,12000);
        if(route==='/api/owner/test') return alerts.test(payload);
        if(route==='/api/owner/broadcast') return alerts.broadcast(payload);
      }
      throw new ApiError(404,'Раздел не найден.');
    }
    const targetDeck = store.personalDeck(user.id);
    const useBridge = bridgeEnabled && user.id === owner;
    const today = studyDay(req.headers['x-luma-time-zone'] ?? req.headers['x-wordroom-time-zone']);
    if (req.method === 'GET' && route === '/api/state') {
      return {
        notifications:await alerts.visit(user.id,zone),
        progress: await store.progress.state(user.id,today),
        holst: await cli?.state(user.id),
        boards: useBridge ? await store.boards.list(user.id) : [],
        deviceSpeech, localSpeech: Boolean(local && speech), serverSpeech: Boolean(!local && speech), bridge: useBridge, local, user, imageAnalysis: Boolean(apiKey),
        cards: (await store.cardsFor(user.id)).map(({ alternatives, deck, ...card }) => card),
        streak: await store.streak(user.id, today), matched: await store.matched(user.id, today),
      };
    }
    if (req.method === 'POST' && route === '/api/speech') {
      if (!speech) throw new ApiError(503,'Распознавание речи пока не настроено.');
      if (!req.headers['content-type']?.startsWith('application/json') || req.headers['sec-fetch-site'] === 'cross-site') throw new ApiError(403,'Открой Luma заново.');
      const payload=await readBody(req,300000);
      if (!local) {
        const now=Date.now();
        if (speechCooldown.get(user.id)>now) throw new ApiError(429,'Подожди пару секунд перед следующей попыткой.');
        speechCooldown.set(user.id,now+2000);
        setTimeout(()=>{ if(speechCooldown.get(user.id)===now+2000) speechCooldown.delete(user.id); },2100).unref();
      }
      return speech(payload,user.id);
    }
    const cardMatch = /^\/api\/cards\/(\d+)$/.exec(route);
    if (req.method === 'DELETE' && cardMatch) {
      const id = Number(cardMatch[1]);
      if (!Number.isSafeInteger(id) || !await store.deleteCard(targetDeck,id))
        throw new ApiError(404, 'Карточка не найдена.');
      return { ok:true };
    }
    if (!['POST', 'PATCH'].includes(req.method)) throw new ApiError(404, 'Страница не найдена.');
    const body = await readBody(req, route === '/api/import' ? 7_100_000 : 24_000);
    if(req.method==='POST'&&route==='/api/notifications') return alerts.settings(user.id,body,zone);
    if (req.method === 'POST' && route === '/api/practice/run') return store.progress.track(user.id,body);
    if (req.method === 'POST' && route === '/api/blitz/start') return store.progress.start(user.id);
    if (req.method === 'POST' && route === '/api/blitz/finish') return store.progress.finish(user.id,today,body.id);
    if (req.method === 'POST' && route === '/api/goal') {
      if (![5,10,20,30].includes(body.target)) throw new ApiError(400,'Выбери цель из списка.');
      const newStudyDay = await store.setGoal(user.id,today,body.target);
      return {newStudyDay,streak:await store.streak(user.id,today)};
    }
    if (cli && req.method === 'POST' && route.startsWith('/api/personal-holst/')) {
      if (!req.headers['content-type']?.startsWith('application/json') || req.headers['sec-fetch-site'] === 'cross-site')
        throw new ApiError(403, 'Открой приложение заново.');
      return cli.post(user.id, route.slice('/api/personal-holst/'.length), body);
    }
    if (useBridge && req.method === 'POST' && route === '/api/boards') {
      return store.boards.request(user.id, boardFromLink(body.url));
    }
    if (useBridge && req.method === 'POST' && route === '/api/boards/remove' && typeof body.id === 'string') {
      return store.boards.remove(user.id, body.id);
    }
    if (req.method === 'POST' && route === '/api/import') {
      return importSource(targetDeck, parseSource(body), 'upload', `user:${user.id}`);
    }
    if (req.method === 'POST' && route === '/api/suggest') {
      if(!req.headers['content-type']?.startsWith('application/json') || req.headers['sec-fetch-site']==='cross-site')
        throw new ApiError(403,'Открой приложение заново.');
      return suggest(user.id,body.term);
    }
    if (req.method === 'POST' && route === '/api/cards') {
      const card = cleanCard(body);
      if (!card) throw new ApiError(400, 'Введи английское слово и перевод на русский.');
      if (!await store.add(targetDeck, card, 'manual')) throw new ApiError(409, 'Это слово уже есть в словаре.');
      return { ok: true };
    }
    if (req.method === 'PATCH' && cardMatch) {
      const id = Number(cardMatch[1]);
      if (!await store.getCard(id, user.id)) throw new ApiError(404, 'Слово недоступно для редактирования.');
      const card = cleanCard(body);
      if (!card) throw new ApiError(400, 'Введи английское слово и перевод на русский.');
      if (!await store.patch(targetDeck, id, card)) throw new ApiError(409, 'Это слово уже есть в словаре.');
      return { ok: true };
    }
    if (req.method === 'POST' && route === '/api/match') {
      const card = Number.isSafeInteger(body.cardId) && await store.getCard(body.cardId, user.id);
      if (!card) throw new ApiError(404, 'Слово недоступно.');
      if (body.translation !== card.translation) throw new ApiError(409, 'Перевод изменился. Обнови страницу.');
      const picked = body.pickedId === undefined || body.pickedId === card.id ? card : Number.isSafeInteger(body.pickedId) && await store.getCard(body.pickedId,user.id);
      if (!picked) throw new ApiError(404,'Слово недоступно.');
      const match = await store.match(user.id,today,card.id,picked.id===card.id,body.run);
      return { ...match, matched: await store.matched(user.id, today), streak: await store.streak(user.id, today) };
    }
    if (req.method === 'POST' && route === '/api/review') {
      const card = Number.isSafeInteger(body.cardId) && await store.getCard(body.cardId, user.id);
      if (!card) throw new ApiError(404, 'Слово недоступно.');
      const choice = typeof body.choice === 'string' && body.choice.length<=200;
      if (body.blitz && (!choice || !body.run)) throw new ApiError(400,'Начни блиц заново.');
      const answer = typeof body.answer === 'string' && body.answer.length <= 240
        ? normalize(body.answer) : '';
      const flashcard = body.answer === undefined && typeof body.remembered === 'boolean';
      if (!choice && !answer && !flashcard) throw new ApiError(400, 'Введи перевод или оцени ответ на карточке.');
      const mode = body.mode ?? 'write';
      if (mode==='interval' && (!flashcard || choice || body.skipped || body.blitz))
        throw new ApiError(400,'Для повторения оцени карточку.');
      if (!['write','reverse','listen','gap','interval'].includes(mode)) throw new ApiError(400,'Неизвестное упражнение.');
      const expected = mode === 'gap' ? gapFor(card)?.answer : ['write','interval'].includes(mode) ? card.translation : card.term;
      if (!expected) throw new ApiError(409,'Пример изменился. Начни тренировку заново.');
      const variants = mode === 'write' ? [card.translation, ...card.translation.split(/[,;/]/), ...card.alternatives] : [expected];
      const correct = choice ? card.translation === body.choice : flashcard ? body.remembered : variants.some(item => normalize(item) === answer);
      const review = await store.review(user.id, card.id, correct, today,body.run,body.blitz ? 'blitz' : mode === 'interval' ? 'interval' : 'practice');
      return { ...review, expected, translation: card.translation, streak: await store.streak(user.id, today) };
    }
    throw new ApiError(404, 'Страница не найдена.');
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self'; img-src 'self' data: blob: " + photoSources + "; connect-src 'self'; base-uri 'none'; form-action 'self'");
    let path;
    try {
      const url = new URL(req.url, 'http://localhost');
      path=url.pathname;
      if (path === '/voice-worker.js') res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'");
      if (url.pathname.startsWith('/api/')) {
        const result = await api(req,url);
        if (url.pathname === '/api/speech/model' && result === tinyPath) {
          res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'private, no-store'});
          await pipeline(createReadStream(tinyPath),res).catch(()=>res.destroy());
        } else respond(res,200,result);
      } else {
        const asset = PATHS.get(url.pathname);
        if (!asset || !['GET', 'HEAD'].includes(req.method)) throw new ApiError(404, 'Страница не найдена.');
        const bytes = await readFile(new URL(`../public/${asset[0]}`, import.meta.url));
        const type = asset[1].startsWith('text/') ? `${asset[1]}; charset=utf-8` : asset[1];
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
        res.end(req.method === 'HEAD' ? undefined : bytes);
      }
    } catch (error) {
      if(path?.startsWith('/api/') && error instanceof ApiError) {
        await security.record(path,error.status,Boolean(req.headers['x-telegram-init-data']))
          .catch(()=>console.error('Ошибка записи журнала безопасности'));
      }
      if (!(error instanceof ApiError)) console.error(error.name, error.code ?? '');
      if (!res.destroyed) respond(res, error.status || 500, {
        error: error.status ? error.message : 'Ошибка сервера.',
        retryAfterMs: error.retryAfterMs,
      });
    }
  });
  let stop;
  server.on('listening',()=>{stop=alerts.start();});
  server.on('close', () => { stop?.(); cli?.close(); store.close(); });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env;
  const local = process.argv.includes('--local');
  if (!local && !env.TELEGRAM_BOT_TOKEN) {
    console.error('Укажи TELEGRAM_BOT_TOKEN в .env или используй npm run dev для работы на этом компьютере.');
    process.exit(1);
  }
  const host = local ? '127.0.0.1' : env.HOST || '127.0.0.1';
  const port = Number(env.PORT || 3000);
  (await createApp({
    speech: local || env.LUMA_SPEECH_ENABLED==='1' ? localSpeech() : undefined,
    local,
    holstClient: env.HOLST_CLI_ENABLED === '0' ? undefined :
      cliClient(local ? './data/holst-local' : env.HOLST_CLI_HOME || './data/holst-users', env.HOLST_CLI_BIN || 'holst',[],
        sessionKey(local,env.HOLST_SESSION_KEY),env.HOLST_RUNTIME_DIR),
    botToken: env.TELEGRAM_BOT_TOKEN,
    ownerId: env.LUMA_OWNER_ID?.trim(),
    supportSecret: env.LUMA_SUPPORT_WEBHOOK_SECRET?.trim(),
    bridgeOwner: env.HOLST_OWNER_TELEGRAM_ID?.trim(),
    holstToken: local && !process.argv.includes('--sync') ? undefined : env.HOLST_SYNC_TOKEN,
    apiKey: env.DEEPSEEK_API_KEY, model: env.DEEPSEEK_MODEL || 'deepseek-flash',
  })).on('error', error => {
    console.error(`Не удалось открыть http://${host}:${port} (${error.code || error.message}).`);
    process.exitCode = 1;
  }).listen(port, host, () => console.log(`Luma · http://${host}:${port}`));
}
