export { extractArchive } from './holst-archive.mjs';

const MAX_EXPORT = 80 * 1024 * 1024;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isLoopback(url) {
  return LOOPBACK.has(url.hostname);
}

async function boundedBytes(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('Файл Holst превышает допустимый размер.');
  }
  const reader = response.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > limit) throw new Error('Файл Holst превышает допустимый размер.');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
}

async function readEvent(response, id) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let data = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error('MCP завершил поток без ответа.');
      pending += decoder.decode(value, { stream: true });
      if (pending.length > 4_000_000) throw new Error('Слишком большой ответ инструментов MCP.');
      let end;
      while ((end = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, end).replace(/\r$/, '');
        pending = pending.slice(end + 1);
        if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        if (!line && data.length) {
          const event = JSON.parse(data.join('\n'));
          data = [];
          if (event.id === id) return event;
        }
      }
      if (data.length > 1000) throw new Error('Слишком большой ответ инструментов MCP.');
    }
  } finally { await reader.cancel().catch(() => {}); }
}

export async function connectMcp(endpoint, fetchImpl = fetch) {
  const url = new URL(endpoint);
  if (!isLoopback(url) || url.protocol !== 'http:' || url.username || url.password) {
    throw new Error('HOLST_MCP_URL должен указывать на локальное приложение Holst по HTTP.');
  }
  let nextId = 0;
  let protocol;
  let session;
  const commonHeaders = () => ({
    Accept: 'application/json, text/event-stream',
    ...(protocol ? { 'MCP-Protocol-Version': protocol } : {}),
    ...(session ? { 'Mcp-Session-Id': session } : {}),
  });
  async function rpc(method, params, timeout = 30_000) {
    const id = method.startsWith('notifications/') ? undefined : ++nextId;
    const response = await fetchImpl(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
      headers: { ...commonHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Holst MCP вернул HTTP ${response.status} для ${method}.`);
    }
    if (!id) { await response.body?.cancel(); return; }
    session ||= response.headers.get('Mcp-Session-Id');
    const event = response.headers.get('content-type')?.includes('text/event-stream')
      ? await readEvent(response, id)
      : JSON.parse(await boundedBytes(response, 4_000_000));
    if (event.id !== id || event.error || event.result == null) throw new Error(`Holst MCP не выполнил ${method}.`);
    if (event.result.isError) {
      const code = event.result.structuredContent?.error?.code;
      throw new Error(`Holst не выполнил ${params?.name || method}${code ? ` (${String(code).slice(0, 40)})` : ''}.`);
    }
    return event.result;
  }
  const init = await rpc('initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Luma', version: '0.1.0' },
  });
  protocol = init.protocolVersion;
  if (!['2025-11-25', '2025-06-18', '2025-03-26'].includes(protocol)) {
    throw new Error('Версия MCP настольного Holst пока не поддерживается.');
  }
  await rpc('notifications/initialized');
  return {
    url,
    async tools() {
      const tools = [];
      let cursor;
      do {
        const page = await rpc('tools/list', cursor ? { cursor } : {});
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor && tools.length < 500);
      return tools;
    },
    call: (name, args) => rpc('tools/call', { name, arguments: args }, 180_000),
    async close() {
      if (!session) return;
      try {
        const response = await fetchImpl(url, {
          method: 'DELETE', headers: commonHeaders(), redirect: 'error', signal: AbortSignal.timeout(3000),
        });
        await response.body?.cancel();
      } catch { /* Desktop expires abandoned sessions. */ }
    },
  };
}

function findDownload(value, base, level = 0) {
  if (!value || level > 12) return;
  const here = (candidate) => {
    try {
      const url = new URL(candidate, base);
      if (url.origin === base.origin && !url.username && !url.password &&
          url.pathname.startsWith(base.pathname.replace(/\/$/, '') + '/download/')) return url;
    } catch { /* Continue through the structured response. */ }
  };
  if (typeof value === 'string') {
    const url = here(value);
    if (url) return url;
    if (value.startsWith('{') || value.startsWith('[')) {
      try { return findDownload(JSON.parse(value), base, level + 1); } catch { return; }
    }
    for (const match of value.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
      const candidate = here(match[0]);
      if (candidate) return candidate;
    }
  } else if (typeof value === 'object') {
    for (const child of Object.values(value)) {
      const url = findDownload(child, base, level + 1);
      if (url) return url;
    }
  }
}

export async function exportBoard(client, boardId, fetchImpl = fetch) {
  const tool = (await client.tools()).find(item => item.name === 'export_holst');
  if (!tool) throw new Error('Обнови настольный Holst: MCP не публикует инструмент export_holst.');
  if (!tool.inputSchema?.properties?.boardId) throw new Error('В этой версии MCP экспорт доски не принимает boardId.');
  const result = await client.call('export_holst', { boardId });
  const link = findDownload(result.structuredContent, client.url) ?? findDownload(result.content, client.url);
  if (!link) throw new Error('Holst MCP не вернул ссылку на архив.');
  const response = await fetchImpl(link, { redirect: 'error', signal: AbortSignal.timeout(45_000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Holst не отдал архив доски (HTTP ${response.status}).`);
  }
  return boundedBytes(response, MAX_EXPORT);
}
