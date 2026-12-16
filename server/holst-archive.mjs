import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { imageUrl } from './deepseek.mjs';

const MAX_BACKUP_BYTES = 1024 * 1024 * 1024;
const MAX_METADATA = 32 * 1024 * 1024;
const MAX_DIRECTORY = 16 * 1024 * 1024;
const MAX_IMAGE = 5_242_880;
const ZIP_FOOTER = Buffer.from([0x50, 0x4b, 0x05, 0x06]);

function invalidArchive() {
  return new Error('Holst вернул архив неизвестного формата.');
}

function parseArchive(size, read) {
  if (size < 22) throw invalidArchive();
  const start = Math.max(0, size - 65_557);
  const tail = read(start, size - start);
  let footer = tail.lastIndexOf(ZIP_FOOTER, tail.length - 22);
  while (footer >= 0 && footer + 22 + tail.readUInt16LE(footer + 20) !== tail.length) {
    if (footer === 0) throw invalidArchive();
    footer = tail.lastIndexOf(ZIP_FOOTER, footer - 1);
  }
  if (footer < 0 || tail.readUInt16LE(footer + 4) || tail.readUInt16LE(footer + 6)) throw invalidArchive();
  const count = tail.readUInt16LE(footer + 10);
  const directorySize = tail.readUInt32LE(footer + 12);
  const directoryStart = tail.readUInt32LE(footer + 16);
  if (count !== tail.readUInt16LE(footer + 8) ||
      directorySize > MAX_DIRECTORY || directoryStart + directorySize > start + footer) throw invalidArchive();

  const directory = read(directoryStart, directorySize);
  const entries = new Map();
  let offset = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > directory.length || directory.readUInt32LE(offset) !== 0x02014b50) throw invalidArchive();
    const nameEnd = offset + 46 + directory.readUInt16LE(offset + 28);
    const next = nameEnd + directory.readUInt16LE(offset + 30) + directory.readUInt16LE(offset + 32);
    if (next > directory.length) throw invalidArchive();
    const name = directory.toString('utf8', offset + 46, nameEnd);
    if (entries.has(name)) throw invalidArchive();
    entries.set(name, {
      flags: directory.readUInt16LE(offset + 8), method: directory.readUInt16LE(offset + 10),
      compressed: directory.readUInt32LE(offset + 20), original: directory.readUInt32LE(offset + 24),
      local: directory.readUInt32LE(offset + 42),
    });
    offset = next;
  }
  return (name, limit) => {
    const entry = entries.get(name);
    if (!entry) return;
    const { flags, local, method, compressed, original } = entry;
    if (original > limit || compressed > limit + 65_536) {
      if (name === 'data.json') throw new Error('Описание доски Holst превышает лимит 32 МиБ.');
      return;
    }
    if (flags & 1 || local + 30 > directoryStart) throw invalidArchive();
    const header = read(local, 30);
    if (header.readUInt32LE(0) !== 0x04034b50 || header.readUInt16LE(8) !== method) throw invalidArchive();
    const dataStart = local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    if (dataStart + compressed > directoryStart) throw invalidArchive();
    const content = read(dataStart, compressed);
    const result = method === 0 ? content : method === 8 ? inflateRawSync(content, { maxOutputLength: limit }) : null;
    if (!result || result.length !== original) throw invalidArchive();
    return result;
  };
}

function richText(node, level = 0) {
  if (!node || level > 25) return '';
  if (Array.isArray(node)) return node.map(part => richText(part, level + 1)).join('');
  if (typeof node.text === 'string') return node.bold ? `**${node.text}**` : node.text;
  const separator = ['paragraph', 'ul-list-item', 'ol-list-item', 'initial'].includes(node.type) ? '\n' : '';
  return richText(node.children, level + 1) + separator;
}

function objectText(state) {
  let children = state?.children;
  if (typeof children === 'string') {
    try { children = JSON.parse(children); } catch { return ''; }
  }
  return richText(children).trim();
}

function* extractEntries(entry) {
  const metadata = entry('data.json', MAX_METADATA);
  if (!metadata) throw new Error('В архиве Holst отсутствует data.json.');
  let data;
  try { data = JSON.parse(metadata.toString('utf8')); }
  catch { throw new Error('Описание доски Holst в data.json повреждено.'); }
  if (!Array.isArray(data?.objects)) throw new Error('В архиве Holst отсутствует список объектов.');
  const seen = new Set();
  for (const item of data.objects) {
    if (item.type === 'image' || (item.type === 'file' && typeof item.fileName === 'string')) {
      const name = item.name || item.fileName;
      if (typeof name !== 'string' || seen.has(name)) continue;
      const ext = /\.(png|jpe?g|gif|webp)$/i.exec(name)?.[1]?.toLowerCase();
      if (!ext) continue;
      const asset = entry(name, MAX_IMAGE);
      if (!asset) continue;
      const mime = /^jpe?g$/.test(ext) ? 'jpeg' : ext;
      const value = `data:image/${mime};base64,${asset.toString('base64')}`;
      try { imageUrl(value); } catch { continue; }
      seen.add(name);
      yield { type: 'image', value };
      continue;
    }
    const note = item.type === 'flip-card'
      ? [objectText(item.frontJsonState), objectText(item.backJsonState)].filter(Boolean).join(' — ')
      : ['sticker', 'simple-text'].includes(item.type) ? objectText(item.jsonState) : '';
    if (/[A-Za-z]/.test(note) && note.length <= 8000) yield { type: 'text', value: note };
  }
}

export function* extractArchive(bytes) {
  yield* extractEntries(parseArchive(bytes.length, (position, length) => bytes.subarray(position, position + length)));
}

export function* extractArchiveFile(path) {
  const fd = openSync(path, 'r');
  try {
    const file = fstatSync(fd);
    if (!file.isFile()) throw invalidArchive();
    if (file.size > MAX_BACKUP_BYTES) throw new Error('Резервная копия Holst превышает лимит 1 ГиБ.');
    const read = (position, length) => {
      const bytes = Buffer.allocUnsafe(length);
      let received = 0;
      while (received < length) {
        const count = readSync(fd, bytes, received, length - received, position + received);
        if (!count) throw invalidArchive();
        received += count;
      }
      return bytes;
    };
    yield* extractEntries(parseArchive(file.size, read));
  } finally {
    closeSync(fd);
  }
}
