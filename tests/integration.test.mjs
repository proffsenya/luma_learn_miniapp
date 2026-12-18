import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import {createApp,isolated,until} from './postgres.mjs';
import { validateTelegram } from '../server/index.mjs';
import { createDeepSeek } from '../server/deepseek.mjs';
import { syncOnce, syncQueue } from '../server/bridge.mjs';
import { extractArchiveFile } from '../server/holst-archive.mjs';
import { streakSummary, studyDay } from '../server/streak.mjs';

const BOT = '123:fake';
const BRIDGE_TOKEN = 'fake-sync-token-at-least-32-chars';
const BOARD = '12345678-1234-4234-8234-123456789abc';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII=', 'base64');
const stamp = () => Math.floor(Date.now() / 1000);
const requestLog = [];

function signed(id, name = 'Learner', date = stamp(), photo_url) {
  const params = new URLSearchParams({
    auth_date: date, user: JSON.stringify({ id, first_name: name, photo_url }),
  });
  const secret = createHmac('sha256', 'WebAppData').update(BOT).digest();
  params.set('hash', createHmac('sha256', secret)
    .update([...params].map(([key, value]) => `${key}=${value}`).join('\n')).digest('hex'));
  return params.toString();
}

// Exercise the actual HTTP request handler in-process, including headers and body parsing.
function request(server, method, url, headers = {}, data) {
  return new Promise((resolve, reject) => {
    const req = Object.assign(Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []), {
      url, method, headers: { 'content-type': 'application/json', ...headers },
    });
    const response = {};
    const res = {
      setHeader() {},
      writeHead(status) { response.status = status; },
      end(body) {
        response.body = typeof body === 'string' ? JSON.parse(body) : body;
        resolve(response);
      },
    };
    Promise.resolve(server.listeners('request')[0](req, res)).catch(reject);
  });
}

function zip(entries) {
  const local = [], directory = [];
  let pointer = 0;
  for (const [name, data] of Object.entries(entries)) {
    const filename = Buffer.from(name);
    const prefix = Buffer.alloc(30);
    prefix.writeUInt32LE(0x04034b50);
    prefix.writeUInt32LE(data.length, 18);
    prefix.writeUInt32LE(data.length, 22);
    prefix.writeUInt16LE(filename.length, 26);
    local.push(prefix, filename, data);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(filename.length, 28);
    dir.writeUInt32LE(pointer, 42);
    directory.push(dir, filename);
    pointer += prefix.length + filename.length + data.length;
  }
  const footer = Buffer.alloc(22);
  footer.writeUInt32LE(0x06054b50);
  footer.writeUInt16LE(directory.length / 2, 8);
  footer.writeUInt16LE(directory.length / 2, 10);
  footer.writeUInt32LE(directory.reduce((sum, item) => sum + item.length, 0), 12);
  footer.writeUInt32LE(pointer, 16);
  return Buffer.concat([...local, ...directory, footer]);
}

test('Telegram signature and freshness', () => {
  const valid = signed(19, 'Ирина');
  assert.deepEqual(validateTelegram(valid, BOT), { id: '19', name: 'Ирина' });
  assert.equal(validateTelegram(valid.replace('auth_date=', 'auth_date=9'), BOT), null);
  assert.equal(validateTelegram(signed(19, 'Ирина', stamp() - 90_000), BOT), null);
  assert.equal(validateTelegram(valid + '&user=%7B%7D', BOT), null);
});

test('Профиль получает только собственную фотографию из подписанных данных Telegram', async t=>{
  const server=await createApp({botToken:BOT});
  t.after(()=>server.emit('close'));
  const url='https://t.me/i/userpic/320/test.svg';
  const state=data=>request(server,'GET','/api/state',{'x-telegram-init-data':data});
  const data=signed(19,'Ирина',stamp(),url);
  assert.equal((await state(data)).body.user.photoUrl,url);
  assert.equal((await state(data.replace('test.svg','other.svg'))).status,401);
  assert.equal((await state(signed(20))).body.user.photoUrl,undefined);
  for (const invalid of ['http://t.me/a','https://t.me.example.org/a','broken',null]) {
    assert.deepEqual((await state(signed(19,'Ирина',stamp(),invalid))).body.user,{id:'19',name:'Ирина'});
  }
});

test('streaks use local calendar days, retain yesterday’s run and reset after a gap', () => {
  const midnight = new Date('2026-12-14T22:15:00Z');
  assert.equal(studyDay('Europe/Moscow', midnight), '2026-12-15');
  assert.equal(studyDay('America/New_York', midnight), '2026-12-14');
  assert.equal(studyDay('invalid', midnight), '2026-12-14');
  const days = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14'];
  const before = streakSummary(days, '2026-12-15');
  assert.equal(before.current, 5);
  assert.equal(before.best, 5);
  assert.equal(before.todayDone, false);
  assert.equal(before.week[0].day, '2026-12-14');
  assert.deepEqual(before.week[1], { day: '2026-12-15', done: false, today: true, future: false });
  assert.equal(streakSummary([...days, '2026-12-15'], '2026-12-15').current, 6);
  assert.equal(streakSummary(days, '2026-12-16').current, 0);
  assert.equal(streakSummary([...days, '2026-12-17'], '2026-12-17').best, 5);
});

test('only a correct answer credits the day, at most once per user', async () => {
  const server = await createApp({ local: true });
  try {
    const headers = { 'x-wordroom-time-zone': 'Europe/Moscow' };
    await request(server, 'POST', '/api/cards', headers, { term: 'read', translation: 'читать' });
    const state = (await request(server, 'GET', '/api/state', headers)).body;
    const cardId = state.cards[0].id;
    assert.equal(state.streak.current, 0);
    assert.equal((await request(server, 'POST', '/api/review', headers, { cardId, answer: '  ' })).status, 400);
    assert.equal((await request(server, 'POST', '/api/review', headers, { cardId })).status, 400);
    const first = (await request(server, 'POST', '/api/review', headers, { cardId, remembered: false })).body;
    assert.equal(first.correct, false);
    assert.equal(first.newStudyDay, false);
    assert.equal(first.streak.current, 0);
    const second = (await request(server, 'POST', '/api/review', headers, { cardId, remembered: true })).body;
    assert.equal(second.newStudyDay, true);
    assert.equal(second.streak.todayDone, true);
    const refreshed = (await request(server, 'GET', '/api/state', headers)).body.streak;
    assert.deepEqual(refreshed, second.streak);
  } finally {
    server.emit('close');
  }
});

test('Holst archive imports a photo and a sticker into a personal library, then deduplicates', async () => {
  const image = { type: 'image', name: 'book.png' };
  const sticker = { type: 'sticker', jsonState: { children: JSON.stringify([
    { type: 'paragraph', children: [{ bold: true, text: 'carry on' }, { text: ' — продолжать' }] },
  ]) } };
  const archive = zip({ 'data.json': Buffer.from(JSON.stringify({ objects: [image, sticker] })), 'book.png': PNG });
  const mockMcp = async (input, opts) => {
    const endpoint = new URL(input);
    if (opts.method === 'DELETE') return new Response(null, { status: 204 });
    if (endpoint.pathname === '/mcp/download/fixture') return new Response(archive);
    const rpc = JSON.parse(opts.body);
    if (rpc.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (rpc.method !== 'initialize') assert.equal(opts.headers['Mcp-Session-Id'], 'fixture-session');
    const result = ({
      initialize: { protocolVersion: '2025-11-25' },
      'tools/list': { tools: [{ name: 'export_holst', inputSchema: { properties: { boardId: { type: 'string' } } } }] },
      'tools/call': { structuredContent: { data: { downloads: [{ url: 'http://127.0.0.1:47641/mcp/download/fixture' }] } } },
    })[rpc.method];
    if (rpc.method === 'tools/call') {
      assert.equal(rpc.params.name, 'export_holst');
      assert.deepEqual(rpc.params.arguments, { boardId: BOARD });
      return new Response(`id: 1\r\nevent: message\r\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result })}\r\n\r\n`,
        { headers: { 'content-type': 'text/event-stream' } });
    }
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result }, { headers: { 'Mcp-Session-Id': 'fixture-session' } });
  };
  const ai = createDeepSeek({ apiKey: 'fixture-ai', fetchImpl: async (url, req) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    const payload = JSON.parse(req.body);
    assert.equal(payload.model, 'deepseek-flash');
    assert.equal(payload.response_format.type, 'json_object');
    const [text, photo] = payload.messages[1].content;
    if (photo) assert.equal(photo.image_url.url, 'data:image/png;base64,' + PNG.toString('base64'));
    else assert.match(text.text, /\*\*carry on\*\*/);
    requestLog.push(photo ? 'photo' : 'sticker');
    const card = photo
      ? { term: 'figure out', translation: 'разобраться', alternatives: ['понять'] }
      : { term: 'carry on', translation: 'продолжать', alternatives: ['продолжить'] };
    return Response.json({ choices: [{ message: { content: JSON.stringify({ cards: [card] }) } }] });
  } });
  const server = await createApp({ botToken: BOT, bridgeOwner: '2', holstToken: BRIDGE_TOKEN, extract: ai });
  try {
    const user = { 'x-telegram-init-data': signed(2) };
    const other = { 'x-telegram-init-data': signed(3) };
    const bridge = { authorization: `Bearer ${BRIDGE_TOKEN}` };
    assert.equal((await request(server, 'GET', '/api/state')).status, 401);
    const { id:binding } = (await request(server, 'POST', '/api/boards', user, { url: 'https://app.holst.so/board/' + BOARD })).body;
    assert.equal((await request(server, 'POST', '/api/holst/status', bridge, { boardId: 'another' })).status, 403);
    const submit = async (action, data) => {
      const result = await request(server, 'POST', `/api/holst/${action}`, bridge, { ...data, boardId: BOARD, binding });
      assert.equal(result.status, 200, JSON.stringify(result.body));
      return result.body;
    };
    assert.deepEqual(await syncOnce({ boardId: BOARD, submit, fetchImpl: mockMcp }), { added: 2, rejected: 0, materials: 2 });
    assert.deepEqual(await syncOnce({ boardId: BOARD, submit, fetchImpl: mockMcp }), { added: 0, rejected: 0, materials: 2 });
    assert.deepEqual(requestLog, ['photo', 'sticker']);
    const word = (await request(server, 'GET', '/api/state', user)).body.cards.find(card => card.term === 'figure out');
    assert.equal(word.origin, 'holst');
    assert.deepEqual((await request(server, 'GET', '/api/state', other)).body.cards, []);
    assert.equal((await request(server, 'PATCH', `/api/cards/${word.id}`, other, { term: 'figure out', translation: 'понять' })).status, 404);
    assert.equal((await request(server, 'POST', '/api/review', user, { cardId: word.id, answer: 'Понять!' })).body.correct, true);
    assert.equal((await request(server, 'PATCH', `/api/cards/${word.id}`, user, { term: 'figure out', translation: 'понять' })).status, 200);
  } finally {
    server.emit('close');
  }
});

test('local profile starts empty, serves its assets over HTTP and allows personal practice without Telegram', async () => {
  const server = await createApp({ local: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await fetch(base);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Luma/);
    const script = await fetch(base + '/app.js');
    assert.match(script.headers.get('content-type'), /text\/javascript/);
    assert.match(await script.text(), /function boot/);
    const css = await fetch(base + '/style.css');
    assert.match(css.headers.get('content-type'), /text\/css/);
    assert.match(await css.text(), /safe-area-inset-bottom/);
    const mascot = await fetch(base + '/pip.webp');
    assert.equal(mascot.headers.get('content-type'), 'image/webp');
    assert.equal(Buffer.from(await mascot.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
    const initial = await (await fetch(base + '/api/state')).json();
    assert.equal(initial.local, true);
    assert.equal('room' in initial, false);
    assert.deepEqual(initial.cards, []);
    assert.equal('assignments' in initial, false);
    assert.deepEqual(initial.boards, []);
    assert.equal(initial.streak.current, 0);
    assert.equal((await fetch(base + '/api/state', {headers:{Origin:'https://unrelated.example'}})).status,403);
    const saved = await request(server, 'POST', '/api/cards', {}, { term: 'sort out', translation: 'уладить' });
    assert.equal(saved.status, 200);
    const right = (await request(server, 'GET', '/api/state')).body.cards.find(card => card.term === 'sort out');
    assert.equal((await request(server, 'POST', '/api/review', {}, { cardId: right.id, remembered: true, mode:'interval' })).body.stage, 1);
  } finally {
    server.close();
    await once(server, 'close');
  }
});

test('private desktop queue checks ownership, survives failure, deduplicates and checks revocation', async t => {
  const second = 'aaaaaaaa-1234-4234-8234-123456789abc';
  const calls = [];
  let revoke;
  const server = await createApp({
    botToken: BOT, bridgeOwner: '2', holstToken: BRIDGE_TOKEN,
    extract: async ({ value }) => {
      calls.push(value);
      if (revoke) await revoke();
      return [{ term: value.trim(), translation: 'тест', alternatives: [], ipa: '', example: '' }];
    },
  });
  t.after(() => server.emit('close'));
  const post = (id, path, body) => request(server, 'POST', '/api/' + path, { 'x-telegram-init-data': signed(id) }, body);
  const state = async id => (await request(server, 'GET', '/api/state', { 'x-telegram-init-data': signed(id) })).body;
  const bridge = (action, body) => request(server, 'POST', '/api/holst/' + action, { authorization: 'Bearer ' + BRIDGE_TOKEN }, body);
  const submit = async (action, body) => {
    const response = await bridge(action, body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const connect = (user, board) => post(user, 'boards', { url: 'https://app.holst.so/board/' + board.toUpperCase() + '?token=private#x' });
  for (const path of ['class','class/join','assignments','boards/decision']) {
    assert.equal((await post(2,path,{})).status,404);
  }
  assert.equal((await post(2,'boards',{url:'https://app.holst.so.invalid/board/'+BOARD})).status,400);
  assert.equal((await connect(3,BOARD)).status,404);
  assert.equal((await post(2,'holst/queue',{})).status,401);
  assert.deepEqual(await submit('queue',{}),{ boards: [] });
  const a = (await connect(2, BOARD)).body.id;
  const b = (await connect(2, second)).body.id;
  assert.equal((await connect(2,BOARD)).body.id,a);
  assert.deepEqual((await state(3)).boards,[]);
  assert.equal((await post(3,'boards/remove',{id:a})).status,404);
  assert.equal((await bridge('import',{ boardId: BOARD, binding: b, type:'text', value:'oops' })).status,403);
  assert.deepEqual((await submit('queue',{})).boards,[{binding:a,boardId:BOARD},{binding:b,boardId:second}]);
  let fail = true, active = 0, first = 'carry on';
  const run = async ({boardId,submit}) => {
    assert.equal(active++,0);
    try {
      if (boardId === BOARD && fail) throw new Error('offline');
      const value = boardId === BOARD ? first : 'come across';
      const { added } = await submit('import',{type:'text',value,student:'1'});
      return { added, rejected:0, materials:1 };
    } finally { active--; }
  };
  const pass = () => syncQueue({submit,run});
  assert.deepEqual((await pass()).map(r=>r.rejected),[1,0]);
  assert.equal((await state(2)).boards.find(row=>row.id===a).sync_ok,0);
  fail = false;
  await pass();
  assert.equal((await state(2)).boards.find(row=>row.id===a).sync_ok,1);
  assert.deepEqual((await pass()).map(r=>r.added),[0,0]);
  assert.deepEqual(calls,['come across','carry on']);
  first = 'move on';
  await pass();
  assert.deepEqual((await state(2)).cards.map(c=>c.term),['move on','carry on','come across']);
  assert.deepEqual((await state(3)).cards,[]);
  assert.deepEqual((await state(1)).cards,[]);
  revoke = () => post(2,'boards/remove',{id:a});
  assert.equal((await bridge('import',{boardId:BOARD,binding:a,type:'text',value:'late'})).status,403);
  assert.equal((await state(2)).cards.length,3);
  assert.equal((await submit('queue',{})).boards.length,1);
});

test('guest backup on disk imports large metadata and sends only new materials to DeepSeek', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'luma-holst-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const path = join(temp, 'lesson.holst');
  const seen = [];
  const server = await createApp({ botToken: BOT, bridgeOwner: '1', holstToken: BRIDGE_TOKEN, extract: async source => {
    seen.push(source.type);
    return [{ term: source.type === 'image' ? 'break down' : source.value, translation: 'проверка',
      alternatives: [], ipa: '', example: '', phrasal: true }];
  } });
  t.after(() => server.emit('close'));
  const owner = { 'x-telegram-init-data': signed(1) };
  const bridge = { authorization: 'Bearer ' + BRIDGE_TOKEN };
  const connected = await request(server, 'POST', '/api/boards', owner,
    { url: 'https://app.holst.so/share/b/' + BOARD });
  assert.equal(connected.status, 200);
  const submit = async (action, body) => {
    const response = await request(server, 'POST', '/api/holst/' + action, bridge, body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const pass = () => syncQueue({ submit, run: options => syncOnce({ ...options, readBoard: ({ boardId }) => {
    assert.equal(boardId, BOARD);
    return extractArchiveFile(path);
  } }) });
  const write = note => writeFile(path, zip({
    'data.json': Buffer.from(JSON.stringify({ padding: 'x'.repeat(8_100_000), objects: [
      { type: 'image', name: 'book.png' },
      { type: 'sticker', jsonState: { children: [{ text: note }] } },
    ] })),
    'book.png': PNG,
  }));

  await write('take up');
  assert.equal((await pass())[0].added, 2);
  assert.equal((await pass())[0].added, 0);
  await write('give away');
  assert.equal((await pass())[0].added, 1);
  assert.deepEqual(seen, ['image', 'text', 'text']);
  const { body } = await request(server, 'GET', '/api/state', owner);
  assert.deepEqual(body.cards.map(card => card.term).sort(), ['break down', 'give away', 'take up']);
});

test('Luma pairs validate ownership and translation, credit once and leave review scheduling intact', async t => {
  const server = await createApp({ botToken: BOT });
  t.after(() => server.emit('close'));
  const auth = id => ({ 'x-telegram-init-data': signed(id), 'x-luma-time-zone': 'Europe/Moscow' });
  const state = async id => (await request(server, 'GET', '/api/state', auth(id))).body;
  await request(server, 'POST', '/api/cards', auth(1), {term:'lake',translation:'озеро'});
  const [card] = (await state(1)).cards;
  const match = (id, translation) => request(server, 'POST', '/api/match', auth(id), {cardId:card.id,translation});
  assert.equal((await match(2,'озеро')).status,404);
  assert.equal((await match(1,'река')).status,409);
  assert.equal((await state(1)).streak.current,0);
  for (let i = 0; i < 2; i++) {
    const result = await match(1,'озеро');
    assert.equal(result.status,200);
    assert.deepEqual(result.body.matched,[card.id]);
    assert.equal(result.body.streak.current,1);
  }
  const saved = await state(1);
  assert.deepEqual(saved.matched,[card.id]);
  assert.deepEqual(saved.cards,[card]);
  assert.deepEqual((await state(2)).matched,[]);
});

test('личные доски Holst разделены по Telegram ID и импортируют только изменения', async t => {
  const users = new Set(), inputs = [], images = [];
  let objects = [
    {id:BOARD, kind:'sticker', text:'old'},
    {id:BOARD, kind:'image', file:{url:'https://storage.example/old.png?a=1'}},
  ];
  const holstClient = {
    connected: id => users.has(id), waiting: () => false, close() {},
    confirm: async id => users.add(id), logout: async id => users.delete(id),
    async *pages() { yield objects; },
    image: async (id, board, object) => {
      images.push([id,board,object]);
      return 'data:image/png;base64,' + PNG.toString('base64');
    },
  };
  const app = await createApp({botToken:BOT, holstClient, apiKey:'test',
    extract: async source => {
      inputs.push(source.type);
      return [{term:source.type === 'text' ? 'carry on' : 'rain', translation:'пример',
        ipa:'', example:'', alternatives:[], phrasal:false}];
    }});
  t.after(() => app.close());
  const call = (id,action,body={}) => request(app,action ? 'POST':'GET',
    action ? '/api/personal-holst/' + action : '/api/state', {'x-telegram-init-data':signed(id)},body);
  const url = 'https://app.holst.so/share/b/' + BOARD;
  assert.equal((await call(1,'attach',{url})).status,403);
  for (const user of [1,2]) {
    assert.equal((await call(user,'confirm')).status,200);
    assert.equal((await call(user,'attach',{url})).status,200);
  }
  assert.deepEqual(inputs,[]);
  const id = (await call(1)).body.holst.boards[0].id;
  assert.equal((await call(2,'sync',{id})).status,403);
  objects[0].text = 'carry on';
  objects[1].file.url = 'https://storage.example/old.png?a=2';
  objects.push({id:BOARD,kind:'image',file:{url:'https://storage.example/new.png'}});
  assert.equal((await call(1,'sync',{id})).status,200);
  await until(async()=>!(await call(1)).body.holst.boards[0].running);
  assert.deepEqual(inputs,['text','image']);
  assert.deepEqual(images,[['1',BOARD,BOARD]]);
  assert.equal((await call(1)).body.holst.boards[0].added,2);
  assert.equal((await call(2)).body.cards.length,0);
  t.mock.timers.enable({apis:['Date'],now:Date.now() + 31000});
  assert.equal((await call(1,'sync',{id})).status,200);
  await until(async()=>!(await call(1)).body.holst.boards[0].running);
  assert.equal(inputs.length,2);
  assert.equal(images.length,1);
  assert.equal((await call(1)).body.holst.boards[0].added,0);
  await call(1,'logout');
  assert.equal((await call(1)).body.holst.boards.length,0);
  assert.equal((await call(1)).body.cards.length,2);
  assert.equal((await call(2)).body.holst.boards.length,1);
});

test('holst-cli 0.5.0 принимает код через stdin и изолирует сессию на диске',
  { skip: !process.env.TEST_HOLST_CLI }, async t => {
    const { createServer } = await import('node:http');
    const { cliClient } = await import('../server/holst-cli.mjs');
    const root = await mkdtemp(join(tmpdir(),'luma-cli-'));
    const mock = createServer((req,res) => {
      res.setHeader('Content-Type','application/json');
      res.setHeader('Set-Cookie','session=fake; Path=/');
      res.end(JSON.stringify({
        '/gapi/login/get_public_options': { hasAccount:true, viaTemporaryPassword:true },
        '/gapi/login/with_email': { token:'csrf' },
        '/gapi/current_user': { id:'u1', name:'Test' },
      }[req.url] || {}));
    }).listen(0,'127.0.0.1');
    await once(mock,'listening');
    const client = cliClient(root, 'holst', ['--base-url','http://127.0.0.1:' + mock.address().port],randomBytes(32));
    t.after(async () => { client.close(); mock.close(); await rm(root,{recursive:true,force:true}); });
    t.mock.timers.enable({apis:['Date'],now:Date.now()});
    await client.start('1','test@example.com');
    t.mock.timers.tick(17000);
    await client.logout('1');
    assert.equal(client.waiting('1'),false);
    assert.equal(client.retryAfterMs('1'),43000);
    assert.equal(client.retryAfterMs('2'),0);
    await assert.rejects(client.start('1','test@example.com'), {status:429, retryAfterMs:43000});
    t.mock.timers.tick(43000);
    assert.equal(client.retryAfterMs('1'),0);
    await client.start('1','test@example.com');
    assert.equal(client.waiting('1'),true);
    await assert.rejects(client.confirm('2','123456'), {status:409});
    await client.confirm('1','123456');
    assert.equal(client.connected('1'),true);
    assert.equal(client.connected('2'),false);
    await client.logout('1');
    assert.equal(client.connected('1'),false);
  });

test('Holst по кнопке проходит все страницы без таймера и обрабатывает фото по одному', async t => {
  const { cliService } = await import('../server/holst-cli.mjs');
  const { openStore } = await import('../server/store.mjs');
  const store = await openStore(await isolated());
  await store.user('1','Student');
  t.mock.timers.enable({apis:['Date','setInterval']});
  let scans = 0, photos = 0, imported = 0, inFlight = 0, peak = 0;
  const client = {
    connected: () => true, waiting: () => false, close() {},
    async *pages() {
      scans++;
      yield [{id:BOARD, kind:'text', text:'old'}];
      if (scans > 1) {
        const rows = Array.from({length:27}, (_,i) => ({
          id:BOARD, kind:'image', file:{url:'https://storage.example/' + i},
        }));
        yield rows.slice(0,21);
        yield rows.slice(20);
      }
    },
    async image() {
      photos++;
      peak = Math.max(peak,++inFlight);
      return 'data:image/png;base64,' + PNG.toString('base64');
    },
  };
  const service = cliService(client,store,async () => {
    await Promise.resolve();
    imported++;
    inFlight--;
    return {added:1};
  },() => true);
  t.after(() => { service.close(); store.close(); });
  await service.post('1','attach',{url:'https://app.holst.so/board/'+BOARD});
  t.mock.timers.tick(3600000);
  assert.equal(scans,1);
  const {id} = (await service.state('1')).boards[0];
  await service.post('1','sync',{id});
  await until(async()=>!(await service.state('1')).boards[0].running);
  assert.equal((await service.state('1')).boards[0].added,27);
  assert.deepEqual([scans,photos,imported,peak],[2,27,27,1]);
});

test('кэш CLI удаляется после чтения и при сбое, файл сессии остаётся', async t => {
  const { cliClient } = await import('../server/holst-cli.mjs');
  const { readdir, readFile } = await import('node:fs/promises');
  const root = await mkdtemp(join(tmpdir(),'luma-cache-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const script = join(root,'mock.cjs');
  await writeFile(script,`
    const fs = require('node:fs');
    const dir = process.argv[process.argv.indexOf('--home')+1];
    fs.mkdirSync(dir+'/cache',{recursive:true});
    fs.writeFileSync(dir+'/cache/snapshot','mock');
    fs.writeFileSync(dir+'/session','keep');
    const start = Number(process.argv[process.argv.indexOf('--offset')+1]);
    if (!process.argv.includes(start ? '--offline' : '--refresh')) process.exit(1);
    console.log(JSON.stringify({board:'${BOARD}',from:start,next:start ? null : 1,objects:[{}]}));
  `);
  const client = cliClient(root,process.execPath,[script],randomBytes(32));
  for (const fail of [false,true]) {
    let pages = 0;
    const read = async () => {
      for await (const page of client.pages('1',BOARD)) {
        pages++;
        assert.equal(page.length,1);
        if (fail) throw Error('interrupted');
      }
    };
    if (fail) await assert.rejects(read(),/interrupted/);
    else await read();
    assert.equal(pages,fail ? 1 : 2);
    const dir = join(root,(await readdir(root)).find(x => x.length === 64));
    assert.deepEqual(await readdir(dir),['session.enc']);
    assert.equal((await readFile(join(dir,'session.enc'))).includes('keep'),false);
  }
});

test('фрейм Holst выбирается по названию или ссылке, исключает соседей и сохраняет свою историю', async t => {
  const { cliClient, cliService } = await import('../server/holst-cli.mjs');
  const { openStore } = await import('../server/store.mjs');
  const root = await mkdtemp(join(tmpdir(),'luma-frame-'));
  const script = join(root,'frame.cjs');
  const frame = '00000000-0000-4000-8000-000000000001';
  const second = '00000000-0000-4000-8000-000000000002';
  const frames = [{id:frame,kind:'frame',text:'Frame 235'}, {id:second,kind:'frame',text:'Lesson'},
    {id:BOARD,kind:'frame',text:'Lesson'}];
  await writeFile(script,`
    const args = process.argv;
    const frames = ${JSON.stringify(frames)};
    const from = Number(args[args.indexOf('--offset')+1]);
    const all = args.includes('-k') && args.includes('frame');
    if (!all && (!args.includes('--frame') || args[args.indexOf('--frame')+1] !== frames[0].id)) process.exit(2);
    const group = '00000000-0000-4000-8000-000000000003';
    const objects = all ? frames : from ? [
      {kind:'group',id:group,parent:frames[0].id},
      {kind:'sticker',id:'aaaaaaaa-1234-4234-8234-123456789abc',parent:frames[0].id,text:'apple'},
      {kind:'text',id:'bbbbbbbb-1234-4234-8234-123456789abc',parent:frames[1].id,text:'outside'}
    ] : [
      ...frames,
      {kind:'image',id:'cccccccc-1234-4234-8234-123456789abc',parent:group,file:{url:'inside'}},
      {kind:'image',id:'dddddddd-1234-4234-8234-123456789abc',parent:frames[1].id,file:{url:'outside'}}
    ];
    console.log(JSON.stringify({board:'${BOARD}',from,next:all || from ? null : objects.length,objects}));
  `);
  const client = cliClient(root,process.execPath,[script],randomBytes(32));
  const downloads = [], imports = [];
  client.connected = () => true;
  client.image = async (user,board,id) => { downloads.push(id); return 'photo'; };
  const store = await openStore(await isolated());
  await store.user('1','Learner');
  const service = cliService(client,store,async (deck,source) => {
    imports.push(source.value);
    return {added:1};
  },() => true);
  t.after(async () => { service.close(); store.close(); await rm(root,{recursive:true,force:true}); });
  const url = 'https://app.holst.so/board/'+BOARD;
  const attach = frame => service.post('1','attach',{url,frame});
  await assert.rejects(attach('missing'),{status:404});
  await assert.rejects(attach('Lesson'),{status:409});
  await assert.rejects(attach('https://app.holst.so/board/'+second+'?objectId='+frame),{status:400});
  await attach('frame 235');
  await assert.rejects(attach(frame),{status:409});
  await attach(url+'?objectId='+second);
  const boards = (await service.state('1')).boards;
  assert.deepEqual(boards.map(b => b.frame_id),[second,frame]);
  assert.deepEqual(imports,[]);
  const {id} = boards[1];
  const sync = async () => {
    await service.post('1','sync',{id});
    for (let i=0; i<300 && (await service.state('1')).boards[1].running; i++)
      await new Promise(r => setTimeout(r,10));
    const row = (await service.state('1')).boards[1];
    assert.equal(row.running,false);
    assert.equal(row.error,null);
    return row.added;
  };
  assert.equal(await sync(),2);
  t.mock.timers.enable({apis:['Date'],now:Date.now()+31000});
  assert.equal(await sync(),0);
  assert.deepEqual(imports.sort(),['apple','photo']);
  assert.deepEqual(downloads,['cccccccc-1234-4234-8234-123456789abc']);
});

test('миграция Holst сохраняет старые привязки и отпечатки при добавлении фреймов', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const {migrate} = await import('../scripts/migrate-sqlite.mjs');
  const {openStore} = await import('../server/store.mjs');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT);
    INSERT INTO users VALUES ('1','Test');
    CREATE TABLE cli_boards(id TEXT PRIMARY KEY,student TEXT REFERENCES users(id),board TEXT,last_sync INTEGER,added INTEGER,error TEXT,UNIQUE(student,board));
    CREATE TABLE cli_seen(binding TEXT REFERENCES cli_boards(id) ON DELETE CASCADE,digest TEXT,PRIMARY KEY(binding,digest));
    INSERT INTO cli_boards VALUES ('old','1','board',1,2,NULL);
    INSERT INTO cli_seen VALUES ('old','saved');`);
  const postgres=await isolated();
  await migrate(db,postgres);
  await assert.rejects(migrate(db,postgres),/не пустая/);
  const repo=await openStore(postgres);
  t.after(()=>repo.close());
  const store=repo.cli;
  assert.equal((await store.list('1'))[0].frame_id,'');
  assert.equal((await store.markers('old')).get('saved'),1);
  await store.attach('1','board',[],{id:BOARD,title:'Frame'});
  assert.equal((await store.list('1')).length,2);
  await store.remove('1','old');
  assert.equal((await store.markers('old')).size,0);
  assert.equal((await store.list('1')).length,1);
});

test('personal uploads and manual edits are private to each Telegram account', async t => {
  const app = await createApp({ botToken: BOT, apiKey: 'test', extract: async () => [
    { term: 'read', translation: 'читать', ipa: '', example: '', alternatives: [] },
  ] });
  t.after(() => app.emit('close'));
  const call = (id, method, path, body) => request(app, method, '/api/' + path, { 'x-telegram-init-data': signed(id) }, body);
  for (const id of [1,2]) {
    const initial = await call(id, 'GET', 'state');
    assert.deepEqual(initial.body.cards, []);
    assert.equal(initial.body.imageAnalysis, true);
    const imported = await call(id, 'POST', 'import', {type:'text',value:'read'});
    assert.equal(imported.body.added,1);
  }
  const [card] = (await call(1,'GET','state')).body.cards;
  const edit = { term:'read', translation:'читать вслух' };
  assert.equal((await call(2,'PATCH','cards/'+card.id,edit)).status,404);
  assert.equal((await call(1,'PATCH','cards/'+card.id,edit)).status,200);
  assert.equal((await call(2,'GET','state')).body.cards[0].translation,'читать');
  assert.equal((await call(1,'GET','state')).body.cards[0].translation,'читать вслух');
});

test('история Holst обновляет отметки по месту, не затирает карточки и продолжает после остановки', async t => {
  const {database}=await import('../server/database.mjs');
  const postgres=await isolated();
  const objects = ['first','second','third'].map(text => ({ kind:'text',id:BOARD,text }));
  const calls = [];
  let release;
  const pause = new Promise(resolve => { release=resolve; });
  const holstClient = {
    connected:()=>true, waiting:()=>false, close(){},
    async *pages() { yield objects.slice(0,2); yield objects.slice(1); },
  };
  const config = {postgres,botToken:BOT,holstClient,apiKey:'test',extract:async ({value})=>{
    calls.push(value);
    if (value === 'second') await pause;
    return [{term:value === 'first' ? 'READ' : value, translation:'перевод',ipa:'',example:'',alternatives:[]}];
  }};
  let app = await createApp(config);
  const db=await database(postgres);
  t.after(async()=>{await db.close();app.emit('close');});
  const markers=()=>db.all('SELECT digest FROM cli_seen ORDER BY digest');
  const call = (path,body,user=1) => request(app,body ? 'POST' : 'GET','/api/'+path,{'x-telegram-init-data':signed(user)},body);
  const state = async () => (await call('state')).body;
  const post = (action,body,user) => call('personal-holst/'+action,body,user);
  const settle = () => until(async()=>!(await state()).holst.boards.some(b=>b.running));
  await call('cards',{term:'read',translation:'читать'});
  const [card] = (await state()).cards;
  await call('review',{cardId:card.id,remembered:true});
  const before = (await state()).cards;
  await post('attach',{url:'https://app.holst.so/board/'+BOARD});
  const {id,remaining} = (await state()).holst.boards[0];
  assert.equal(remaining,3);
  const initial = await markers();
  assert.equal(initial.length,3);
  assert.equal((await post('history',{id,limit:1},2)).status,403);
  assert.equal((await post('history',{id,limit:4})).status,400);
  await post('sync',{id});
  await settle();
  assert.deepEqual(calls,[]);
  await post('history',{id,limit:1});
  await settle();
  assert.deepEqual((await state()).cards,before);
  assert.equal((await state()).holst.boards[0].remaining,2);
  assert.deepEqual(await markers(),initial);
  await post('history',{id,limit:2});
  await until(()=>calls.includes('second'));
  assert.equal((await post('stop',{id},2)).status,404);
  assert.equal((await post('stop',{id})).status,200);
  release();
  await settle();
  assert.equal((await state()).holst.boards[0].remaining,1);
  app.emit('close');
  app=await createApp(config);
  await post('history',{id,limit:1});
  await settle();
  assert.equal((await state()).holst.boards[0].remaining,0);
  assert.deepEqual(await markers(),initial);
  assert.deepEqual(calls,['first','second','third']);
  assert.equal((await state()).cards.length,3);
  assert.equal((await post('history',{id,limit:1})).status,400);
});

test('Фрейм 342 захватывает близкие свободные стикеры только по согласию', async () => {
  const {frameContents} = await import('../server/holst-cli.mjs');
  const nodes = new Map();
  const add = o => nodes.set(o.id,o);
  add({kind:'frame',id:'342',x:0,y:0,width:1264,height:768});
  add({kind:'frame',id:'343',x:1265,y:0,width:1264,height:768});
  add({kind:'frame',id:'344',x:0,y:968,width:1264,height:768});
  const note = (id,x,y,extra) => add({id,kind:'sticker',x,y,width:96,height:96,...extra});
  note('child',0,0,{parent:'342'});
  for (const x of [42,142,244,601,705]) note(x,x,-101);
  note('below',20,778);
  note('tie',20,820);
  note('far',20,-300);
  note('other',1270,-101);
  note('owned',30,-101,{parent:'343'});
  note('photo',30,-101,{kind:'image'});
  assert.deepEqual(frameContents(nodes,'342').map(o=>o.id),['child']);
  assert.deepEqual(frameContents(nodes,'342',true).map(o=>o.id),['child',42,142,244,601,705,'below']);
});

test('Вся доска, затем только новый урок без повторного распознавания', async t => {
  const frame = '00000000-0000-4000-8000-000000000001';
  const objects = [{id:BOARD,kind:'sticker',text:'before'}];
  const calls = [];
  const holstClient = {
    connected:()=>true,waiting:()=>false,close(){},
    async *pages(user,board,options={}) {
      if (options.framesOnly) yield [{kind:'frame',id:frame,text:'Фрейм 342'}];
      else if (options.frameId) yield options.nearby ? objects.slice(1,3) : objects.slice(1,2);
      else yield objects;
    }
  };
  const app = await createApp({botToken:BOT,apiKey:'test',holstClient,extract:async ({value})=>{
    calls.push(value);
    return [{term:value,translation:'слово',ipa:'',example:'',alternatives:[]}];
  }});
  t.after(()=>app.emit('close'));
  const call = (path,body,user=1) => request(app,body?'POST':'GET','/api/'+path,{'x-telegram-init-data':signed(user)},body);
  const state = async () => (await call('state')).body;
  const post = (action,body,user) => call('personal-holst/'+action,body,user);
  const settle = () => until(async()=>!(await state()).holst.boards.some(b=>b.running));
  const url = 'https://app.holst.so/board/'+BOARD;
  await post('attach',{url});
  const {id} = (await state()).holst.boards[0];
  objects.push({id:frame,kind:'text',text:'after'});
  assert.equal((await post('all',{id})).status,400);
  assert.equal((await post('all',{id,confirmed:true},2)).status,403);
  assert.equal((await post('all',{id,confirmed:true})).status,200);
  await settle();
  assert.deepEqual(calls,['before','after']);
  assert.equal((await state()).holst.boards[0].remaining,0);
  await post('all',{id,confirmed:true});
  await settle();
  assert.equal((await post('frames',{id},2)).status,403);
  assert.equal((await post('frames',{id})).body.frames[0].id,frame);
  await post('attach',{url,frame,nearby:'on'});
  const lesson = (await state()).holst.boards[0];
  assert.equal(lesson.nearby,1);
  assert.equal((await post('all',{id:lesson.id,confirmed:true})).status,400);
  objects.push({id:BOARD,kind:'sticker',text:'lesson'},{id:BOARD,kind:'text',text:'unrelated'});
  await post('sync',{id:lesson.id});
  await settle();
  assert.deepEqual(calls,['before','after','lesson']);
  assert.equal((await state()).cards.length,3);
  assert.equal((await post('nearby',{id:lesson.id,enabled:false},2)).status,404);
  await post('nearby',{id:lesson.id,enabled:false});
  assert.equal((await state()).holst.boards[0].nearby,0);
});

test('Удаление личной карточки очищает повторения и пары, сохраняя серию и чужие слова', async t => {
  const app = await createApp({botToken:BOT});
  t.after(() => app.emit('close'));
  const call = (id,method,path,body) => request(app,method,'/api/'+path,{'x-telegram-init-data':signed(id)},body);
  const state = async id => (await call(id,'GET','state')).body;
  const card = {term:'apple',translation:'яблоко'};
  for (const id of [1,2]) await call(id,'POST','cards',card);
  const {id} = (await state(1)).cards[0];
  await call(1,'POST','review',{cardId:id,remembered:true});
  await call(1,'POST','match',{cardId:id,translation:card.translation});
  const before = await state(1);
  assert.deepEqual(before.matched,[id]);
  assert.equal((await call(2,'DELETE','cards/'+id)).status,404);
  assert.deepEqual((await state(1)).cards,before.cards);
  assert.equal((await call(1,'DELETE','cards/'+id)).status,200);
  const after = await state(1);
  assert.deepEqual(after.cards,[]);
  assert.deepEqual(after.matched,[]);
  assert.deepEqual(after.streak,before.streak);
  assert.equal((await state(2)).cards.length,1);
  assert.equal((await call(1,'DELETE','cards/'+id)).status,404);
});

test('Распознавание аудио работает локально и с авторизацией Telegram и не оценивает карточку автоматически', async t => {
  let calls = 0;
  const speech = async () => { calls++; return {text:'Figure out'}; };
  for (const local of [true,false]) {
    const app = await createApp({local,botToken:BOT,speech});
    t.after(()=>app.emit('close'));
    const headers = {'x-telegram-init-data':signed(1)};
    const state = (await request(app,'GET','/api/state',headers)).body;
    assert.equal(state.localSpeech,local);
    assert.equal(state.serverSpeech,!local);
    if (!local) assert.equal((await request(app,'POST','/api/speech',{},{})).status,401);
    const result = await request(app,'POST','/api/speech',headers,{audio:'AAAA'});
    assert.equal(result.status,200);
    assert.equal(result.body.text,'Figure out');
    assert.equal((await request(app,'POST','/api/speech',{...headers,'sec-fetch-site':'cross-site'},{audio:'AAAA'})).status,403);
    if (!local) assert.equal((await request(app,'POST','/api/speech',headers,{})).status,429);
    assert.deepEqual((await request(app,'GET','/api/state',headers)).body.streak,state.streak);
  }
  assert.equal(calls,2);
  const disabled = await createApp({botToken:BOT});
  t.after(()=>disabled.emit('close'));
  assert.equal((await request(disabled,'POST','/api/speech',{'x-telegram-init-data':signed(1)},{})).status,503);
});

test('Задания с пропуском учитывают форму слова и границы выражения', async () => {
  const {gapFor,exercises} = await import('../public/practice.js');
  assert.deepEqual(gapFor({term:'carry on',example:'She carried on working.'}),{prompt:'She _____ working.',answer:'carried on'});
  assert.equal(gapFor({term:'art',example:'The party starts soon.'}),null);
  assert.equal(gapFor({term:'read',example:''}),null);
  const cards = Array.from({length:20},(_,id)=>({id,term:'consider',example:'We are considering moving.'}));
  const mix = exercises(cards,'mix',true);
  assert.equal(mix.length,10);
  assert.equal(new Set(mix.map(t=>t.card.id)).size,10);
  assert.deepEqual(new Set(mix.map(t=>t.mode)),new Set(['write','reverse','voice','listen','gap']));
  assert.ok(mix.every((t,i)=>t.mode !== mix[i-1]?.mode));
  const plain = cards.map(({id,term})=>({id,term}));
  assert.equal(exercises(plain,'gap',true).length,0);
  assert.ok(exercises(plain,'mix',false).every(t=>!['gap','listen','cards'].includes(t.mode)));
});

test('Проверка аудирования, обратного перевода и формы слова в контексте', async t => {
  const app = await createApp({local:true});
  t.after(()=>app.emit('close'));
  await request(app,'POST','/api/cards',{}, {term:'consider',translation:'рассматривать',example:'We are considering moving.'});
  const [card] = (await request(app,'GET','/api/state',{})).body.cards;
  const review = async (mode,answer) => (await request(app,'POST','/api/review',{}, {mode,answer,cardId:card.id})).body;
  assert.equal((await review('listen','Consider!')).correct,true);
  assert.equal((await review('reverse','рассматривать')).correct,false);
  assert.equal((await review('reverse','consider')).correct,true);
  assert.equal((await review('gap','consider')).expected,'considering');
  assert.equal((await review('gap','considering')).correct,true);
  assert.equal((await review('write','рассматривать')).correct,true);
});

test('Серия за пять разных слов объединяет пары и ответы, переживает перезапуск и не засчитывает ошибки', async t => {
  const root = await mkdtemp(join(tmpdir(),'luma-goal-'));
  const config = {postgres:await isolated(),botToken:BOT};
  let app=await createApp(config);
  t.after(async()=>{app.emit('close');await rm(root,{recursive:true,force:true});});
  const call = async (path,body,user=1) => (await request(app,body?'POST':'GET','/api/'+path,{'x-telegram-init-data':signed(user)},body)).body;
  for (const term of ['one','two','three','four','five','six']) await call('cards',{term,translation:'число'});
  await call('goal',{target:5});
  const {cards,streak}=await call('state');
  assert.equal(streak.goal,5);
  const answer = (i,remembered=true)=>call('review',{cardId:cards[i].id,remembered});
  const pair = i=>call('match',{cardId:cards[i].id,translation:'число'});
  assert.equal((await pair(0)).streak.count,1);
  assert.equal((await answer(0)).streak.count,1);
  assert.equal((await answer(1,false)).streak.count,1);
  assert.equal((await answer(1)).streak.count,2);
  app.emit('close');
  app=await createApp(config);
  assert.equal((await call('state')).streak.count,2);
  assert.equal((await call('state',null,2)).streak.count,0);
  await answer(2);
  assert.equal((await pair(3)).streak.todayDone,false);
  const result = await pair(4);
  assert.equal(result.newStudyDay,true);
  assert.equal(result.streak.current,1);
  assert.equal(result.streak.count,5);
  assert.equal((await answer(5)).newStudyDay,false);
});

test('Личная цель сохраняется после перезапуска, учитывает прогресс и не отменяет зачтённый день', async t => {
  const root = await mkdtemp(join(tmpdir(),'luma-target-'));
  const config = {postgres:await isolated(),botToken:BOT};
  let app=await createApp(config);
  t.after(async()=>{app.emit('close');await rm(root,{recursive:true,force:true});});
  const call = (path,body,user=1) => request(app,body?'POST':'GET','/api/'+path,{'x-telegram-init-data':signed(user)},body);
  const state = async user => (await call('state',null,user)).body;
  const goal = async target => (await call('goal',{target})).body;
  for (let i=0;i<22;i++) await call('cards',{term:'word'+i,translation:'слово'});
  const initial = await state();
  assert.equal(initial.streak.goal,10);
  assert.equal((await call('goal',{target:7})).status,400);
  for (const card of initial.cards.slice(0,5)) await call('review',{cardId:card.id,remembered:true});
  assert.equal((await goal(20)).streak.count,5);
  assert.equal((await goal(30)).streak.goal,22);
  app.emit('close');
  app=await createApp(config);
  assert.equal((await state()).streak.target,30);
  assert.equal((await state(2)).streak.target,10);
  assert.equal((await goal(5)).newStudyDay,true);
  assert.equal((await goal(20)).streak.todayDone,true);
  assert.equal((await state()).streak.count,5);
  const {exercises} = await import('../public/practice.js');
  const cards=Array.from({length:35},(_,id)=>({id,term:'word'}));
  for (const target of [5,10,20,30]) {
    const tasks=exercises(cards,'mix',true,target);
    assert.equal(tasks.length,target);
    assert.equal(new Set(tasks.map(t=>t.card.id)).size,target);
  }
  assert.equal(exercises(initial.cards,'mix',true,30).length,22);
});

test('XP, комбо, награда за финиш, защита от повторов и изоляция аккаунтов', async t=>{
  const server=await createApp({botToken:BOT});
  t.after(()=>server.emit('close'));
  const call=(path,body,id=1)=>request(server,body?'POST':'GET','/api/'+path,{'x-telegram-init-data':signed(id)},body);
  for (let i=0;i<10;i++) await call('cards',{term:'lake'+i,translation:'озеро'});
  const {cards}=(await call('state')).body;
  const answer=step=>call('review',{cardId:cards[step].id,choice:'озеро',run:{id:'abcdef123456',size:10,step}});
  for(let i=0;i<10;i++) {
    const {body:r}=await answer(i);
    assert.equal(r.reward.bonus,({3:3,5:5,10:10})[i+1]||0);
    assert.equal(r.reward.finish,i===9);
    assert.equal(r.reward.combo,i+1);
  }
  assert.equal((await answer(9)).status,409);
  const {progress}= (await call('state')).body;
  assert.equal(progress.xp,78);
  assert.equal(progress.days.at(-1).count,10);
  assert.equal((await call('state',null,2)).body.progress.xp,0);
  const miss=await call('match',{cardId:cards[0].id,pickedId:cards[1].id,translation:'озеро'});
  assert.equal(miss.body.reward.combo,0);
  assert.deepEqual(miss.body.matched,[]);
  for(let i=0;i<4;i++) await call('review',{cardId:cards[i].id,remembered:true});
  assert.equal((await call('state')).body.progress.level,2);
});

test('Блиц засчитывает только первые 60 секунд и выдаёт бонус один раз', async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const server=await createApp({local:true});
  t.after(()=>server.emit('close'));
  const post=(path,body)=>request(server,'POST','/api/'+path,{},body);
  await post('cards',{term:'apple',translation:'яблоко'});
  const {id}=(await post('blitz/start',{})).body;
  const choose=step=>post('review',{cardId:1,blitz:true,choice:step?'груша':'яблоко',run:{step,id,size:0}});
  assert.equal((await choose(0)).body.correct,true);
  t.mock.timers.tick(59999);
  assert.equal((await choose(1)).body.correct,false);
  assert.equal((await post('blitz/finish',{id})).body.remaining,1);
  t.mock.timers.tick(1);
  assert.equal((await choose(2)).status,409);
  const {body}=await post('blitz/finish',{id});
  assert.equal(body.correct,1);
  assert.equal(body.attempts,2);
  assert.equal(body.reward.gained,10);
  assert.equal((await post('blitz/finish',{id})).body.reward,undefined);
});

test('Новый день оставляет серию до полуночи, пропущенный день прерывает её даже при старой заморозке', async ()=>{
  const {openStore}=await import('../server/store.mjs');
  const db=await openStore(await isolated());
  try {
    await db.user('one','One');
    await db.add(db.personalDeck('one'),{term:'tree',translation:'дерево',ipa:'',example:'',alternatives:[]},'manual');
    const study=day=>db.review('one',1,true,'2026-12-'+day);
    const state=day=>db.streak('one','2026-12-'+day);
    await study(10);await study(11);
    assert.equal((await state(12)).current,2);
    assert.equal((await state(12)).todayDone,false);
    await db.db.run("INSERT INTO freezes VALUES('one','2026-12-12')");
    assert.equal((await state(13)).current,0);
    assert.equal((await state(13)).best,2);
    await study(13);
    assert.equal((await state(13)).current,1);
    assert.equal((await state(13)).todayDone,true);
    assert.equal((await state(15)).current,0);
    assert.equal((await db.db.one('SELECT count(*) AS n FROM freezes')).n,1);
  } finally {db.close();}
});

test('Приоритет ошибок, восстановление слова и уникальные варианты перевода', async ()=>{
  const {priority,needsPractice,choices}=await import('../public/practice.js');
  const hard={attempts:5,correct:1,stage:0,due:Date.now()+3000};
  assert.ok(priority(hard)>priority({attempts:5,correct:5,stage:5,due:Date.now()+3000}));
  assert.equal(needsPractice({...hard,stage:1}),true);
  assert.equal(needsPractice({...hard,stage:2}),false);
  const cards=['ёж','ЕЖ','дом','кот','снег'].map(translation=>({translation}));
  const options=choices(cards[0],cards);
  assert.equal(options.length,4);
  assert.ok(options.includes('ёж'));
  assert.ok(!options.includes('ЕЖ'));
});

test('Перенос SQLite сохраняет ID и время, следующая карточка получает свободный номер',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {migrate}=await import('../scripts/migrate-sqlite.mjs');
  const source=new DatabaseSync(':memory:');
  t.after(()=>source.close());
  source.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT);
    INSERT INTO users VALUES ('local','Test');
    CREATE TABLE cards(id INTEGER PRIMARY KEY, deck TEXT, term_key TEXT,term TEXT,
      translation TEXT,ipa TEXT,example TEXT,alternatives TEXT,origin TEXT,created INTEGER);
    INSERT INTO cards VALUES(184,'user:local','first','first','первый','','','[]','manual',1797413529586);
    CREATE TABLE reviews(user_id TEXT,card_id INTEGER,stage INTEGER,due INTEGER,attempts INTEGER,correct INTEGER);
    INSERT INTO reviews VALUES('local',999,1,1797413529587,2,1);`);
  const postgres=await isolated();
  await assert.rejects(migrate(source,postgres),{code:'23503'});
  source.exec('UPDATE reviews SET card_id=184');
  const counts=await migrate(source,postgres);
  assert.equal(counts.reviews,1);
  const app=await createApp({postgres,local:true});
  t.after(()=>app.emit('close'));
  assert.equal((await request(app,'POST','/api/cards',{}, {term:'second',translation:'второй'})).status,200);
  const {cards}=(await request(app,'GET','/api/state',{})).body;
  const prior=cards.find(c=>c.id===184);
  assert.equal(prior.created,1797413529586);
  assert.equal(prior.due,1797413529587);
  assert.equal(cards.find(c=>c.term==='second').id,185);
});

test('PostgreSQL сериализует параллельные ответы, сохраняет XP и исключает дубли',async t=>{
  const app=await createApp({local:true});
  t.after(()=>app.emit('close'));
  const post=(path,body)=>request(app,'POST','/api/'+path,{},body);
  const state=async()=>(await request(app,'GET','/api/state',{})).body;
  const created=await Promise.all(Array.from({length:6},()=>post('cards',{term:'read',translation:'читать'})));
  assert.equal(created.filter(r=>r.status===200).length,1);
  assert.equal(created.filter(r=>r.status===409).length,5);
  const cardId=(await state()).cards[0].id;
  const attempts=await Promise.all(Array.from({length:10},()=>post('review',{cardId,remembered:true})));
  assert.ok(attempts.every(r=>r.status===200));
  assert.equal(attempts.filter(r=>r.body.newStudyDay).length,1);
  const final=await state();
  assert.equal(final.cards[0].attempts,10);
  assert.equal(final.progress.xp,68);
  assert.equal(final.progress.combo,10);
  assert.equal(final.streak.count,1);
  const run={id:'12345678abcde',size:1,step:0};
  const replay=await Promise.all([1,2].map(()=>post('review',{cardId,remembered:true,run})));
  assert.deepEqual(replay.map(r=>r.status).sort(),[200,409]);
  assert.equal((await state()).progress.xp,83);
});

test('Только интервальное повторение меняет срок, ошибки практики учитываются отдельно', async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const server=await createApp({local:true});
  t.after(()=>server.emit('close'));
  const post=(path,body)=>request(server,'POST','/api/'+path,{},body);
  await post('cards',{term:'apple',translation:'яблоко'});
  const review=body=>post('review',{cardId:1,...body});
  const repeat=remembered=>review({mode:'interval',remembered});
  const card=async()=>(await request(server,'GET','/api/state')).body.cards[0];
  await review({answer:'яблоко'});
  assert.equal((await card()).due,0);
  assert.equal((await repeat(false)).body.due,Date.now()+600000);
  t.mock.timers.tick(600000);
  for (const [index,days] of [1,3,7,14,30,30].entries()) {
    const due=Date.now()+days*86400000;
    assert.equal((await repeat(true)).body.due,due);
    assert.equal((await repeat(true)).status,409);
    const before=await card();
    await review({choice:'груша'});
    assert.equal((await card()).correct_streak,0);
    await review({remembered:true});
    await review({mode:'reverse',answer:'apple'});
    const after=await card();
    assert.equal(after.correct_streak,2);
    assert.equal(after.stage,Math.min(5,index+1));
    assert.equal(after.due,due);
    assert.equal(after.attempts,before.attempts+3);
    assert.equal(after.correct,before.correct+2);
    t.mock.timers.tick(days*86400000);
  }
});

test('Панель владельца, подписки и рассылка с подтверждением',async t=>{
  const sent=[];
  const config={postgres:await isolated(),botToken:BOT,ownerId:'42',send:async(id,text)=>{sent.push({id,text});return {ok:true};}};
  const app=await createApp(config);
  t.after(()=>app.emit('close'));
  const call=(id,path,data)=>request(app,data?'POST':'GET','/api/'+path,{'x-telegram-init-data':signed(id)},data);
  assert.equal((await call(42,'state')).body.notifications.owner,true);
  assert.equal((await call(21,'state')).body.notifications.owner,false);
  assert.equal((await call(21,'owner/stats')).status,403);
  assert.equal((await call(21,'owner/test',{kind:'streak'})).status,403);
  assert.equal((await call(42,'owner/test',{kind:'streak',chat_id:21})).status,200);
  assert.equal(sent[0].id,'42');
  assert.equal((await call(21,'notifications',{key:'news',enabled:true})).status,200);
  const stats=(await call(42,'owner/stats')).body;
  assert.equal(stats.total,2);
  assert.equal(stats.active,2);
  assert.equal(stats.subscribers,1);
  const msg={text:'Ура!',recipients:1,confirmed:true};
  assert.equal((await call(21,'owner/broadcast',msg)).status,403);
  assert.equal((await call(42,'owner/broadcast',{...msg,confirmed:false})).status,403);
  assert.equal((await call(42,'owner/broadcast',{...msg,recipients:2})).status,409);
  assert.equal((await call(42,'owner/broadcast',msg)).body.queued,1);
  assert.equal((await call(42,'owner/broadcast',msg)).status,409);
  const {database}=await import('../server/database.mjs');
  const {notifications}=await import('../server/notifications.mjs');
  const db=await database(config.postgres);
  t.after(()=>db.close());
  const n=notifications(db,config);
  await Promise.all([n.dispatch(),n.dispatch()]);
  assert.equal(sent.length,2);
  assert.equal(sent[1].id,'21');
  assert.equal((await call(42,'owner/stats')).body.history[0].sent,1);
  await call(42,'owner/broadcast',{...msg,text:'Второе'});
  await call(21,'notifications',{key:'news',enabled:false});
  await n.dispatch();
  assert.equal(sent.length,2);
  const local=await createApp({...config,local:true});
  t.after(()=>local.emit('close'));
  assert.equal((await request(local,'POST','/api/owner/broadcast',{},msg)).status,403);
});

test('Напоминания по часовому поясу, защита от повторов и выполненная цель',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-16T09:10:00Z')});
  const {openStore}=await import('../server/store.mjs');
  const {notifications}=await import('../server/notifications.mjs');
  const store=await openStore(await isolated());
  t.after(()=>store.close());
  const sent=[];
  const n=notifications(store.db,{send:async(id,text)=>{sent.push(text);return {ok:true};},streak:store.streak});
  await store.user('33','Test');
  for(const key of ['review','words','streak'])await n.settings('33',{key,enabled:true},'Europe/Moscow');
  t.mock.timers.tick(1000);
  await store.add('user:33',{term:'test',translation:'тест',ipa:'',example:'',alternatives:[]},'manual');
  await store.db.run("INSERT INTO reviews(user_id,card_id,stage,due,attempts,correct) VALUES('33',1,1,1,1,1)");
  await store.db.run("INSERT INTO study_days VALUES ('33','2026-12-15')");
  const tick=async hours=>{
    t.mock.timers.tick(hours*3600000);
    for(let i=0;i<2;i++){await n.plan();await n.dispatch();}
  };
  await tick(0);
  await tick(6);
  await tick(2);
  assert.deepEqual(sent.map(s=>[...s][0]),['🧠','📚','🔥']);
  await store.db.run("INSERT INTO study_days VALUES ('33','2026-12-17')");
  await tick(22);
  await tick(2);
  assert.equal(sent.length,3);
});

test('Локальные напоминания изолированы от Telegram-рассылки и идут только владельцу',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-16T18:12:00Z')});
  const {openStore}=await import('../server/store.mjs');
  const {notifications}=await import('../server/notifications.mjs');
  const store=await openStore(await isolated());
  t.after(()=>store.close());
  const sent=[];
  const cfg={ownerId:'42',botToken:BOT,send:async id=>{sent.push(id);return {ok:true};}};
  const local=notifications(store.db,{...cfg,local:true});
  const prod=notifications(store.db,cfg);
  await store.user('local','Local');
  await store.user('21','Test');
  await prod.settings('21',{key:'news',enabled:true},'UTC');
  await prod.broadcast({text:'Новости',confirmed:true,recipients:1});
  await local.settings('local',{key:'words',enabled:true},'UTC');
  t.mock.timers.tick(1000);
  await store.add('user:local',{term:'test',translation:'тест',ipa:'',example:'',alternatives:[]},'manual');
  await local.plan();
  await local.dispatch();
  await local.dispatch();
  assert.deepEqual(sent,['42']);
  await prod.dispatch();
  assert.deepEqual(sent,['42','21']);
});

test('Напоминания включены при первом входе, новости отдельно, ручное отключение сохраняется',async t=>{
  const postgres=await isolated();
  const config={postgres,botToken:BOT};
  const app=await createApp(config);
  const headers={'x-telegram-init-data':signed(42)};
  const prefs=async server=>(await request(server,'GET','/api/state',headers)).body.notifications;
  const initial=await prefs(app);
  assert.deepEqual([initial.review,initial.streak,initial.words,initial.news],[true,true,true,false]);
  for(const key of ['review','streak','words']){
    assert.equal((await request(app,'POST','/api/notifications',headers,{key,enabled:false})).status,200);
  }
  app.emit('close');
  const reopened=await createApp(config);
  t.after(()=>reopened.emit('close'));
  const saved=await prefs(reopened);
  assert.deepEqual([saved.review,saved.streak,saved.words,saved.news],[false,false,false,false]);
});

test('Журнал видит только владелец, записи группируются и не содержат личных данных',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const app=await createApp({botToken:BOT,ownerId:'42'});
  t.after(()=>app.emit('close'));
  const stats=id=>request(app,'GET','/api/owner/stats',{'x-telegram-init-data':signed(id,'private-name')});
  assert.deepEqual((await stats(42)).body.security,[]);
  for(let i=0;i<2;i++) assert.equal((await stats(5)).status,403);
  await request(app,'GET','/api/state?secret=private-value',{'x-telegram-init-data':'private-secret'});
  const entries=(await stats(42)).body.security;
  assert.deepEqual(entries.map(e=>e.count).sort(),[1,2]);
  assert.doesNotMatch(JSON.stringify(entries),/private/);
  assert.equal((await request(app,'GET','/api/state',{'x-telegram-init-data':signed(5)})).body.security,undefined);
  t.mock.timers.tick(31*86400000);
  assert.deepEqual((await stats(42)).body.security,[]);
});

test('Шифрование Holst переносит старую сессию, защищает от подмены и удаляет временные данные при ошибке',async t=>{
  const {vault}=await import('../server/holst-vault.mjs');
  const {mkdir,readFile,access}=await import('node:fs/promises');
  const root=await mkdtemp(join(tmpdir(),'luma-vault-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const key=randomBytes(32),id='a'.repeat(64),other='b'.repeat(64);
  const dir=join(root,id),file=join(dir,'session.enc');
  await mkdir(dir);
  await writeFile(join(dir,'session'),'secret-fixture');
  const v=vault(root,key);
  await assert.rejects(access(join(dir,'session')),{code:'ENOENT'});
  const bytes=await readFile(file);
  assert.equal(bytes.includes('secret-fixture'),false);
  await assert.rejects(v.run(id,async tmp=>{
    assert.equal(await readFile(join(tmp,'session'),'utf8'),'secret-fixture');
    throw Error('interrupted');
  }),/interrupted/);
  await assert.rejects(access(join(v.work(id),'session')),{code:'ENOENT'});
  await v.run(id,tmp=>writeFile(join(tmp,'session'),'refreshed'));
  assert.throws(()=>vault(root,randomBytes(32)));
  const reopened=vault(root,key);
  await reopened.run(id,async tmp=>assert.equal(await readFile(join(tmp,'session'),'utf8'),'refreshed'));
  await mkdir(join(root,other));
  await writeFile(join(root,other,'session.enc'),bytes);
  await assert.rejects(reopened.run(other,()=>assert.fail('Подмена')));
  bytes[30]^=1;
  await writeFile(file,bytes);
  await assert.rejects(reopened.run(id,()=>assert.fail('Подмена')));
});

test('Уровни требуют 100, 150, 200 XP и далее',async()=>{
  const {levelProgress}=await import('../public/practice.js');
  let xp=0;
  for(let n=1;n<100;n++){
    const required=100+(n-1)*50;
    assert.deepEqual(levelProgress(xp),{level:n,earned:0,required});
    xp+=required;
    assert.equal(levelProgress(xp-1).level,n);
  }
});

test('Раунды без верных ответов не приносят XP, включая блиц',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const server=await createApp({local:true});
  t.after(()=>server.emit('close'));
  const post=async(path,body)=>(await request(server,'POST','/api/'+path,{},body)).body;
  await post('cards',{term:'apple',translation:'яблоко'});
  const miss=await post('review',{cardId:1,remembered:false,run:{id:'empty-round-1',size:1,step:0}});
  assert.equal(miss.reward.finish,true);
  assert.equal(miss.reward.gained,0);
  for(const attempts of [0,1]) {
    const {id}=await post('blitz/start',{});
    if(attempts) await post('review',{cardId:1,blitz:true,choice:'груша',run:{id,size:0,step:0}});
    t.mock.timers.tick(60001);
    const end=await post('blitz/finish',{id});
    assert.equal(end.attempts,attempts);
    assert.equal(end.reward,undefined);
  }
  const done=await post('review',{cardId:1,remembered:true,run:{id:'first-hit-12',size:1,step:0}});
  assert.equal(done.reward.xp,15);
});

test('Аналитика владельца считает визиты, возвраты и прерванные тренировки без дублей',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,5,1,12)});
  const postgres=await isolated();
  const app=await createApp({botToken:BOT,ownerId:'42',postgres});
  t.after(()=>app.emit('close'));
  const call=(id,path,data)=>request(app,data?'POST':'GET','/api/'+path,{'x-telegram-init-data':signed(id,'Personal name')},data);
  const stats=async()=>(await call(42,'owner/stats')).body.analytics;
  const {database}=await import('../server/database.mjs');
  const db=await database(postgres);
  t.after(()=>db.close());
  await db.run("INSERT INTO users VALUES ('99','existing'),('local','local')");
  await db.run("INSERT INTO notification_settings(user_id,seen,zone) VALUES('99',1,'UTC')");
  await db.run("INSERT INTO game_runs(user_id,kind,id,started,done) VALUES ('99','practice','old',$1,1),('local','practice','test',$1,1)",Date.now());
  const day=86400000;
  for(const id of [99,11,11,22]) await call(id,'state');
  assert.equal((await call(11,'owner/stats')).status,403);
  const first=(await stats()).daily;
  assert.equal(first.at(-2).tracked,false);
  assert.deepEqual(first.at(-1),{day:'2026-06-01',tracked:true,active:3,registrations:2,returning:1});
  t.mock.timers.tick(day);
  await call(11,'state');
  assert.equal((await stats()).reports[30].retention[0].eligible,0);
  t.mock.timers.tick(6*day);
  await call(22,'state');
  t.mock.timers.tick(day);
  await call(11,'state');
  await call(11,'cards',{term:'dog',translation:'собака'});
  const run={mode:'mix',size:1,id:'a'.repeat(32),step:0};
  for(let i=0;i<2;i++) assert.equal((await call(11,'practice/run',run)).status,200);
  await call(11,'practice/run',{...run,id:'b'.repeat(32)});
  assert.equal((await call(11,'review',{cardId:1,remembered:true,run})).body.reward.finish,true);
  assert.equal((await call(11,'practice/run',{...run,finished:true})).status,400);
  const browse={mode:'browse',size:56,id:'c'.repeat(32)};
  await call(11,'practice/run',{...browse,finished:true});
  await call(11,'practice/run',browse);
  const report=await stats();
  assert.equal(report.daily.at(-1).returning,1);
  assert.deepEqual(report.reports[30].retention,[{offset:1,returned:1,eligible:2},{offset:7,returned:1,eligible:2}]);
  assert.deepEqual(report.reports[7].retention[1],{offset:7,returned:1,eligible:2});
  assert.deepEqual(report.reports[7].modes,[{mode:'mix',starts:2,completed:1,users:1},{mode:'browse',starts:1,completed:1,users:1}]);
  assert.equal(report.reports[30].modes.find(m=>m.mode==='practice').starts,1);
  assert.doesNotMatch(JSON.stringify(report),/Personal name|dog|собака/);
});
