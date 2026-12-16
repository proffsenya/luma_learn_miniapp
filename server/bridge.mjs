import { createHash } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { connectMcp, exportBoard, extractArchive, isLoopback } from './holst.mjs';

const defaultEndpoint = 'http://127.0.0.1:47641/mcp';
const fingerprint = ({ type, value }) => createHash('sha256').update(type + '\n' + value).digest('hex');

async function* readMcpBoard({ endpoint, boardId, fetchImpl }) {
  const client = await connectMcp(endpoint, fetchImpl);
  let bytes;
  try { bytes = await exportBoard(client, boardId, fetchImpl); }
  finally { await client.close(); }
  yield* extractArchive(bytes);
}

export async function syncOnce({ endpoint = defaultEndpoint, boardId, submit, fetchImpl = fetch, readBoard = readMcpBoard }) {
  let added = 0;
  let rejected = 0;
  const seen = new Set();
  let batch = new Map();
  async function sendBatch() {
    const { known } = await submit('seen', { fingerprints: [...batch.keys()] });
    const existing = new Set(known);
    for (const [id, source] of batch) {
      if (existing.has(id)) continue;
      try {
        const result = await submit('import', source);
        added += result.added;
      } catch {
        rejected++;
      }
    }
    batch = new Map();
  }
  for await (const source of readBoard({ endpoint, boardId, fetchImpl })) {
    if (source.type === 'text') source.value = source.value.trim();
    const id = fingerprint(source);
    if (seen.has(id)) continue;
    seen.add(id);
    batch.set(id, source);
    // Keep base64 photos out of memory once their deduplication and import finish.
    if (batch.size >= 8) await sendBatch();
  }
  if (batch.size) await sendBatch();
  return { added, rejected, materials: seen.size };
}

// One worker processes a fresh snapshot per pass. A bad export must not block the next student.
export async function syncQueue({ endpoint, submit, run = syncOnce, onlyBoard }) {
  const { boards } = await submit('queue', {});
  const results = [];
  for (const { boardId, binding } of boards) {
    if (onlyBoard && boardId !== onlyBoard) continue;
    const send = (action, data) => submit(action, { ...data, boardId, binding });
    try {
      const result = await run({ endpoint, boardId, submit: send });
      await send('status', { ok: !result.rejected, added: result.added });
      results.push({ boardId, ...result });
    } catch (error) {
      await send('status', { ok: false }).catch(() => {});
      results.push({ boardId, rejected: 1, error: error.message });
    }
  }
  return results;
}

async function main() {
  const env = process.env;
  const endpoint = env.HOLST_MCP_URL || defaultEndpoint;
  const mode = env.HOLST_EXPORT_MODE || 'mcp';
  if (process.argv.includes('--tools')) {
    const client = await connectMcp(endpoint);
    try { console.log(JSON.stringify(await client.tools(), null, 2)); }
    finally { await client.close(); }
    return;
  }
  if (mode !== 'mcp' && mode !== 'browser') throw new Error('HOLST_EXPORT_MODE должен быть browser или mcp.');
  if (process.argv[2] === '--login') {
    const { loginToHolst } = await import('./holst-browser.mjs');
    return loginToHolst(process.argv[3]);
  }
  const token = env.HOLST_SYNC_TOKEN;
  if (!token || token.length < 32 || !env.WORDROOM_URL) {
    throw new Error('Заполни WORDROOM_URL и HOLST_SYNC_TOKEN в .env.holst.');
  }
  const appUrl = new URL(env.WORDROOM_URL);
  if (appUrl.username || appUrl.password || !(appUrl.protocol === 'https:' || (appUrl.protocol === 'http:' && isLoopback(appUrl)))) {
    throw new Error('WORDROOM_URL должен использовать HTTPS за пределами localhost.');
  }
  const seconds = Math.max(30, Number(env.HOLST_POLL_SECONDS || (mode === 'browser' ? 900 : 120)));
  if (!Number.isFinite(seconds) || seconds > 3600) throw new Error('HOLST_POLL_SECONDS должен быть от 30 до 3600.');
  const once = process.argv.includes('--once');
  async function submit(action, body) {
    const response = await fetch(new URL(`/api/holst/${action}`, appUrl), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(125_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Luma вернул HTTP ${response.status} на шаге ${action}.`);
    }
    return response.json();
  }
  const browser = mode === 'browser' ? (await import('./holst-browser.mjs')).browserBoardReader() : null;
  const run = browser ? options => syncOnce({ ...options, readBoard: browser.readBoard }) : syncOnce;
  try {
    do {
      try {
        const results = await syncQueue({ endpoint, submit, run, onlyBoard: env.HOLST_BOARD_ID?.trim().toLowerCase() });
        if (!results.length) console.log('Нет подтверждённых досок для проверки.');
        for (const result of results) {
          const summary = result.error || `${result.materials} материалов, ${result.added} новых слов, ${result.rejected} ошибок.`;
          console.log(`[${new Date().toISOString()}] Holst ${result.boardId.slice(0,8)} · ${summary}`);
          if (once && result.rejected) process.exitCode = 1;
        }
      } catch (error) {
        console.error(`Синхронизация Holst: ${error.message}`);
        if (once) process.exitCode = 1;
      }
      if (!once) await pause(seconds * 1000);
    } while (!once);
  } finally {
    await browser?.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => {
    console.error(error.message === 'fetch failed'
      ? 'Не удалось подключиться к Holst MCP. Открой настольное приложение Holst на этом компьютере.'
      : error.message);
    process.exitCode = 1;
  });
}
