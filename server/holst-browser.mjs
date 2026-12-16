import { chmod, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium } from 'playwright';
import { boardFromLink } from './boards.mjs';
import { extractArchiveFile } from './holst-archive.mjs';

const origin = 'https://app.holst.so';
const exportLabel = /^(?:Export(?: board)?|Экспорт(?: доски)?)$/i;
const backupLabel = /^(?:Download board backup|Скачать резервную копию(?: доски)?)$/i;

async function openBrowser(headless) {
  const profile = resolve(process.env.HOLST_BROWSER_PROFILE || 'data/holst-browser');
  await mkdir(profile, { recursive: true, mode: 0o700 });
  await chmod(profile, 0o700);
  try {
    return await chromium.launchPersistentContext(profile, {
      headless, acceptDownloads: true, viewport: { width: 1360, height: 900 },
      executablePath: process.env.HOLST_BROWSER_EXECUTABLE || undefined,
    });
  } catch (error) {
    if (error.message.includes('Executable doesn\'t exist')) {
      throw new Error('Установи браузер командой npx playwright install chromium.');
    }
    throw error;
  }
}

export async function loginToHolst(link = origin) {
  if (link !== origin) boardFromLink(link);
  const context = await openBrowser(false);
  try {
    const closed = new Promise(done => context.once('close', done));
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(link, { waitUntil: 'domcontentloaded' });
    console.log('Войди в Holst, открой доску под гостевым аккаунтом и закрой браузер. Вход сохранится в профиле.');
    await closed;
  } finally {
    await context.close();
  }
}

async function openExportMenu(page) {
  const labeled = page.getByRole('button', { name: exportLabel }).or(page.locator(
    '[title="Export" i], [title="Экспорт" i], [aria-label="Export" i], [aria-label="Экспорт" i]',
  )).first();
  if (await labeled.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true, () => false)) {
    await labeled.click({ timeout: 5_000 });
    return;
  }

  // Some Holst builds expose the toolbar icon's label only on hover. Confirm the label before clicking.
  const icons = await page.locator('svg:visible').evaluateAll(items => items.flatMap(item => {
    const box = item.getBoundingClientRect();
    return box.width >= 14 && box.width <= 44 && box.height >= 14 && box.height <= 44 &&
      box.left >= 12 && box.right <= 520 && box.top >= 0 && box.bottom <= 125
      ? [{ x: box.left + box.width / 2, y: box.top + box.height / 2 }] : [];
  }));
  const tooltip = page.getByText(exportLabel).filter({ visible: true }).first();
  for (const { x, y } of icons.slice(0, 18)) {
    await page.mouse.move(x, y);
    if (await tooltip.waitFor({ state: 'visible', timeout: 850 }).then(() => true, () => false)) {
      await page.mouse.click(x, y);
      return;
    }
  }
  throw new Error('На доске Holst не найдена кнопка экспорта. Проверь гостевой доступ и вход в браузере.');
}

async function downloadBackup(page, boardId) {
  const direct = origin + '/board/' + boardId;
  const shared = origin + '/share/b/' + boardId;
  if (boardFromLink(direct) !== boardId) throw new Error('Некорректный ID доски Holst.');
  const backup = page.getByText(backupLabel).filter({ visible: true }).first();
  let lastError;
  for (const url of [shared, direct]) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      if (boardFromLink(page.url()) !== boardId) throw new Error('Браузер открыл другую доску Holst.');
      await openExportMenu(page);
      await backup.waitFor({ state: 'visible', timeout: 6_000 });
      if (boardFromLink(page.url()) !== boardId) throw new Error('Браузер открыл другую доску Holst.');
      lastError = null;
      break;
    } catch (error) { lastError = error; }
  }
  if (lastError) {
    throw new Error('Holst не показал «Скачать резервную копию». Проверь права гостя и вход через npm run holst:login.',
      { cause: lastError });
  }
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 240_000 }), backup.click({ timeout: 5_000 }),
  ]);
  if (!/\.holst$/i.test(download.suggestedFilename())) {
    await download.cancel();
    await download.delete();
    throw new Error('Вместо резервной копии .holst браузер скачал другой файл.');
  }
  return download;
}

async function downloadedPath(download) {
  const timer = new AbortController();
  try {
    return await Promise.race([
      download.path(),
      pause(480_000, null, { signal: timer.signal }).then(() => {
        throw new Error('Скачивание резервной копии Holst не завершилось за восемь минут.');
      }),
    ]);
  } catch (error) {
    await download.cancel().catch(() => {});
    throw error;
  } finally {
    timer.abort();
  }
}

export function browserBoardReader() {
  let active;
  return {
    async *readBoard({ boardId }) {
      if (!active) {
        const context = await openBrowser(true);
        active = context;
        context.once('close', () => { active = undefined; });
      }
      const page = await active.newPage();
      let download;
      try {
        let file;
        try {
          download = await downloadBackup(page, boardId);
          file = await downloadedPath(download);
        } finally {
          await page.close();
        }
        yield* extractArchiveFile(file);
      } finally {
        await download?.delete().catch(() => {});
      }
    },
    async close() { await active?.close(); },
  };
}
